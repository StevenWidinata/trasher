"""Train version 2 on real-world photos (data/split2.csv, from prepare_real.py).

Usage: python train_v2.py --model convnext_tiny.dinov3_lvd1689m --name v2_tiny
       python train_v2.py ... --teacher v2_big    # also learn from a larger model
Writes runs/<name>/best.pt (averaged weights, best on the val exam) and history.json.
Pass --resume to carry on after an interruption.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import random
import time
from collections import Counter

import numpy as np
import timm
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image
from timm.optim import param_groups_layer_decay
from timm.utils import ModelEmaV3
from torch.utils.data import Dataset, WeightedRandomSampler
from torchvision.transforms import v2 as T

from exam import Photos, load, predict, rows2, score, show
from threads import ThreadLoader, free_gb, guard
from train import HERE, MEAN, STD, TARGETS, eval_tf

NONE_SHARE = 0.07


class Webcam:
    """What a cheap camera and a messy room do to an item."""

    def __init__(self, size: int, scenes: list[str]):
        self.scenes = scenes
        self.size = size
        self.crop = T.RandomResizedCrop(size, scale=(0.35, 1.0), ratio=(0.75, 1.33), antialias=True)
        self.place = T.Compose([T.RandomHorizontalFlip(), T.RandomVerticalFlip(0.15), T.RandomApply([T.RandomRotation(35)], p=0.35)])
        self.light = T.Compose([T.ColorJitter(0.45, 0.4, 0.35, 0.05), T.RandomGrayscale(0.04)])
        self.end = T.Compose([T.ToImage(), T.ToDtype(torch.float32, scale=True), T.Normalize(MEAN, STD),
                              T.RandomErasing(p=0.25, scale=(0.02, 0.2), value="random")])

    def __call__(self, img: Image.Image) -> torch.Tensor:
        s = self.size
        if random.random() < 0.18:
            # Smaller in the frame, in front of a room with a person in it or a plain wall.
            if random.random() < 0.6:
                bg = Image.open(HERE / random.choice(self.scenes)).convert("RGB").resize((s, s))
            else:
                bg = Image.new("RGB", (s, s), tuple(random.randint(20, 245) for _ in range(3)))
            k = random.uniform(0.55, 0.9)
            w, h = img.size
            f = s * k / max(w, h)
            small = img.resize((max(8, round(w * f)), max(8, round(h * f))), Image.Resampling.BILINEAR)
            bg.paste(small, (random.randint(0, s - small.width), random.randint(0, s - small.height)))
            img = bg
        else:
            img = self.crop(img)
        img = self.light(self.place(img))
        if random.random() < 0.2:  # soft focus: a low-resolution crop scaled up
            d = random.randint(int(s * 0.3), int(s * 0.8))
            img = img.resize((d, d), Image.Resampling.BILINEAR).resize((s, s), Image.Resampling.BILINEAR)
        if random.random() < 0.15:  # motion blur
            k = random.choice([5, 7, 9])
            a = np.asarray(img, dtype=np.float32)
            ax = random.randint(0, 1)
            img = Image.fromarray(np.mean([np.roll(a, i - k // 2, ax) for i in range(k)], 0).astype(np.uint8))
        if random.random() < 0.25:  # sensor noise
            a = np.asarray(img, dtype=np.float32)
            a = a + np.random.normal(0, random.uniform(3, 18), a.shape)
            img = Image.fromarray(a.clip(0, 255).astype(np.uint8))
        if random.random() < 0.3:
            b = io.BytesIO()
            img.save(b, "JPEG", quality=random.randint(25, 80))
            img = Image.open(b).convert("RGB")
        return self.end(img)


class Items(Dataset):
    def __init__(self, items, tf):
        self.items, self.tf = items, tf

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        r = self.items[i]
        t = TARGETS.index(r["target"]) if r["target"] in TARGETS else -1
        return self.tf(Image.open(HERE / r["path"]).convert("RGB")), t


def weights(items) -> list[float]:
    """Every truck equally often; within a truck, a source counts by the root of its size."""
    n = Counter((r["target"], r["source"]) for r in items)
    per = Counter()
    for (t, _), c in n.items():
        per[t] += math.sqrt(c)
    out = []
    for r in items:
        c, t = n[(r["target"], r["source"])], r["target"]
        share = NONE_SHARE if t == "none" else (1 - NONE_SHARE) / len(TARGETS)
        out.append(share * math.sqrt(c) / per[t] / c)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--per-epoch", type=int, default=24000)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--accum", type=int, default=2)
    ap.add_argument("--lr", type=float, default=2e-4)
    ap.add_argument("--layer-decay", type=float, default=0.8)
    ap.add_argument("--drop-path", type=float, default=0.15)
    ap.add_argument("--size", type=int, default=224)
    ap.add_argument("--workers", type=int, default=10)
    ap.add_argument("--checkpointing", action="store_true", help="less GPU memory, slower")
    ap.add_argument("--teacher")
    ap.add_argument("--final", action="store_true", help="train on the val photos too; keeps the last epoch, not the best")
    ap.add_argument("--resume", action="store_true")
    a = ap.parse_args()

    torch.manual_seed(0)
    torch.backends.cudnn.benchmark = True
    out = HERE / "runs" / a.name
    out.mkdir(parents=True, exist_ok=True)
    items, val = rows2("train"), rows2("val")
    if a.final:
        # The recipe is settled: learn from the val half too. The test half stays unseen.
        items += val
    scenes = [r["path"] for r in items if r["target"] == "none"]
    def photos(n: int):
        return ThreadLoader(Items(items, Webcam(a.size, scenes)), a.batch, a.workers, drop_last=True,
                            sampler=WeightedRandomSampler(share, n, replacement=True))

    share = weights(items)
    batches = a.per_epoch // a.batch
    guard()

    val_dl = ThreadLoader(Photos(val, eval_tf(a.size)), 64, a.workers)

    model = timm.create_model(a.model, pretrained=True, num_classes=len(TARGETS), drop_path_rate=a.drop_path)
    if a.checkpointing:
        model.set_grad_checkpointing()
    model.cuda().to(memory_format=torch.channels_last)
    groups = param_groups_layer_decay(model, weight_decay=0.05, layer_decay=a.layer_decay)
    head = {id(p) for p in model.get_classifier().parameters()}
    for g in groups:
        g["lr"] = a.lr * g["lr_scale"] * (4 if any(id(p) in head for p in g["params"]) else 1)
    opt = torch.optim.AdamW(groups)
    per = batches // a.accum
    steps, warm = per * a.epochs, per // 2
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: (s + 1) / warm if s < warm else 0.01 + 0.99 * 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, steps - warm))))
    scaler = torch.amp.GradScaler()
    ema = ModelEmaV3(model, decay=0.9985, use_warmup=True)
    teacher = load(a.teacher)[0] if a.teacher else None

    def save(epoch: int, done: int, total: float) -> None:
        """Everything needed to go on; done = batches finished in the epoch after this one."""
        torch.save({"model": model.state_dict(), "ema": ema.module.state_dict(), "opt": opt.state_dict(), "sched": sched.state_dict(),
                    "scaler": scaler.state_dict(), "best": best, "history": history, "epoch": epoch, "done": done, "total": total}, out / "last.tmp")
        os.replace(out / "last.tmp", out / "last.pt")

    best, history, first, done, total = 0.0, [], 1, 0, 0.0
    if a.resume and (out / "last.pt").exists():
        ck = torch.load(out / "last.pt", map_location="cpu", weights_only=False)
        model.load_state_dict(ck["model"]); ema.module.load_state_dict(ck["ema"]); opt.load_state_dict(ck["opt"])
        sched.load_state_dict(ck["sched"]); scaler.load_state_dict(ck["scaler"])
        best, history, first = ck["best"], ck["history"], ck["epoch"] + 1
        done, total = ck.get("done", 0), ck.get("total", 0.0)
        print(f"resumed: epoch {first}, batch {done}", flush=True)

    for epoch in range(first, a.epochs + 1):
        model.train()
        t0, skipped, step = time.time(), done, (epoch - 1) * per + done // a.accum
        # A resumed epoch must not draw the same photos again.
        for seed in (torch.manual_seed, random.seed, np.random.seed):
            seed(epoch * 100_000 + done)
        for i, (x, y) in enumerate(photos((batches - done) * a.batch), done):
            x = x.cuda(non_blocking=True).to(memory_format=torch.channels_last)
            y = y.cuda(non_blocking=True)
            # Hard label, smoothed. Hands and faces: every truck equally likely.
            goal = torch.full((len(y), len(TARGETS)), 0.1 / len(TARGETS), device="cuda")
            goal[y >= 0] = goal[y >= 0].scatter_add(1, y[y >= 0, None], torch.full((int((y >= 0).sum()), 1), 0.9, device="cuda"))
            goal[y < 0] = 1 / len(TARGETS)
            with torch.autocast("cuda", dtype=torch.float16):
                z = model(x).float()
                if teacher:
                    with torch.no_grad():
                        soft = teacher(x).float().softmax(1)
                    goal = torch.where((y >= 0)[:, None], 0.4 * goal + 0.6 * soft, goal)
                loss = -(goal * F.log_softmax(z, 1)).sum(1).mean()
            scaler.scale(loss / a.accum).backward()
            total += loss.item()
            if (i + 1) % a.accum == 0:
                scaler.unscale_(opt)
                nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                scaler.step(opt)
                scaler.update()
                opt.zero_grad(set_to_none=True)
                sched.step()
                step += 1
                ema.update(model, step)
            if (i + 1) % 150 == 0:
                print(f"  {i + 1}/{batches}  {(i + 1 - skipped) * a.batch / (time.time() - t0):.0f} img/s  free {free_gb()[0]:.1f} GB, commit {free_gb()[1]:.1f} GB", flush=True)
            if (i + 1) % 400 == 0 and i + 1 < batches:
                save(epoch - 1, i + 1, total)
        r = score(val, predict([ema.module.eval()], val, dl=val_dl)[0])
        r.update(epoch=epoch, loss=total / batches, seconds=time.time() - t0)
        history.append(r)
        (out / "history.json").write_text(json.dumps(history, indent=1))
        show(f"epoch {epoch}  loss {total / batches:.3f}  {time.time() - t0:.0f}s", r)
        # Real photos decide, but the studio photos must not be given up.
        mark = 0.85 * r["real"] + 0.15 * r["sources"]["studio"]["balanced"]
        if mark > best or a.final:
            best = mark
            torch.save({"model": a.model, "size": a.size, "targets": TARGETS, "state": ema.module.state_dict()}, out / "best.pt")
        done, total = 0, 0.0
        save(epoch, 0, 0.0)
        print(f"  mark {mark:.4f}  best {best:.4f}", flush=True)
    print("training done", flush=True)


if __name__ == "__main__":
    main()
