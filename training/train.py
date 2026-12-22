"""Fine-tune a pretrained backbone on the 7 trucks.

Usage: python train.py --model convnextv2_nano.fcmae_ft_in22k_in1k --epochs 14
Writes runs/<name>/best.pt, history.json and, after training, the test report.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import time
from pathlib import Path

import timm
import torch
import torch.nn as nn
from PIL import Image
from torch.utils.data import DataLoader, Dataset, WeightedRandomSampler
from torchvision.transforms import v2 as T

HERE = Path(__file__).resolve().parent
TARGETS = ["organic", "plastic", "paper", "glass", "metal", "hazardous", "residual"]
MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)


def rows(split: str) -> list[dict]:
    with (HERE / "data" / "split.csv").open() as f:
        return [r for r in csv.DictReader(f) if r["split"] == split]


class Items(Dataset):
    def __init__(self, items: list[dict], tf):
        self.items, self.tf = items, tf

    def __len__(self) -> int:
        return len(self.items)

    def __getitem__(self, i):
        r = self.items[i]
        img = Image.open(HERE / r["path"]).convert("RGB")
        return self.tf(img), TARGETS.index(r["target"])


def train_tf(size: int):
    # Webcam conditions: off-centre items, hands in the way, dim or warm
    # light, motion blur, any orientation.
    return T.Compose([
        T.RandomResizedCrop(size, scale=(0.45, 1.0), ratio=(0.75, 1.33), antialias=True),
        T.RandomHorizontalFlip(),
        T.RandomVerticalFlip(0.2),
        T.RandomApply([T.RandomRotation(25)], p=0.3),
        T.ColorJitter(0.35, 0.35, 0.3, 0.04),
        T.RandomGrayscale(0.05),
        T.RandomApply([T.GaussianBlur(5, sigma=(0.1, 1.6))], p=0.2),
        T.ToImage(),
        T.ToDtype(torch.float32, scale=True),
        T.Normalize(MEAN, STD),
        T.RandomErasing(p=0.25, scale=(0.02, 0.15), value="random"),
    ])


def eval_tf(size: int):
    return T.Compose([
        T.Resize(size, antialias=True),
        T.CenterCrop(size),
        T.ToImage(),
        T.ToDtype(torch.float32, scale=True),
        T.Normalize(MEAN, STD),
    ])


def balanced_sampler(items: list[dict]) -> WeightedRandomSampler:
    counts = {t: 0 for t in TARGETS}
    for r in items:
        counts[r["target"]] += 1
    # Square-root balancing: rare trucks are seen more often without
    # repeating their few photos to the point of memorising them.
    w = [1.0 / math.sqrt(counts[r["target"]]) for r in items]
    return WeightedRandomSampler(w, num_samples=len(items), replacement=True)


@torch.no_grad()
def evaluate(model, loader, device, tta: bool = False) -> tuple[float, list[int], list[int], list[list[float]]]:
    model.eval()
    preds, labels, probs = [], [], []
    for x, y in loader:
        x = x.to(device, non_blocking=True)
        with torch.autocast("cuda", dtype=torch.float16):
            logits = model(x)
            if tta:
                logits = (logits + model(torch.flip(x, dims=[3]))) / 2
        p = logits.float().softmax(1)
        probs += p.cpu().tolist()
        preds += p.argmax(1).cpu().tolist()
        labels += y.tolist()
    acc = sum(int(a == b) for a, b in zip(preds, labels)) / len(labels)
    return acc, preds, labels, probs


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="convnextv2_nano.fcmae_ft_in22k_in1k")
    ap.add_argument("--name", default=None)
    ap.add_argument("--epochs", type=int, default=14)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=3e-4)
    ap.add_argument("--size", type=int, default=224)
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()

    name = args.name or args.model.split(".")[0]
    out = HERE / "runs" / name
    out.mkdir(parents=True, exist_ok=True)
    device = "cuda"
    torch.backends.cudnn.benchmark = True

    train_items, val_items = rows("train"), rows("val")
    train_dl = DataLoader(
        Items(train_items, train_tf(args.size)), batch_size=args.batch, sampler=balanced_sampler(train_items),
        num_workers=args.workers, pin_memory=True, persistent_workers=True, drop_last=True,
    )
    val_dl = DataLoader(
        Items(val_items, eval_tf(args.size)), batch_size=96, num_workers=args.workers,
        pin_memory=True, persistent_workers=True,
    )

    model = timm.create_model(args.model, pretrained=True, num_classes=len(TARGETS), drop_path_rate=0.1)
    model.to(device).to(memory_format=torch.channels_last)

    # The new head learns faster than the pretrained body.
    head = list(model.get_classifier().parameters())
    head_ids = {id(p) for p in head}
    body = [p for p in model.parameters() if id(p) not in head_ids]
    opt = torch.optim.AdamW(
        [{"params": body, "lr": args.lr}, {"params": head, "lr": args.lr * 5}], weight_decay=0.05,
    )
    steps = args.epochs * len(train_dl)
    warm = len(train_dl)
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: (s + 1) / warm if s < warm else 0.5 * (1 + math.cos(math.pi * (s - warm) / (steps - warm))),
    )
    scaler = torch.amp.GradScaler()
    loss_fn = nn.CrossEntropyLoss(label_smoothing=0.1)

    best, history = 0.0, []
    for epoch in range(1, args.epochs + 1):
        model.train()
        t0, total, n = time.time(), 0.0, 0
        for x, y in train_dl:
            x = x.to(device, non_blocking=True).to(memory_format=torch.channels_last)
            y = y.to(device, non_blocking=True)
            with torch.autocast("cuda", dtype=torch.float16):
                loss = loss_fn(model(x), y)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt)
            scaler.update()
            sched.step()
            total += loss.item() * len(y)
            n += len(y)
            if (n // len(y)) % 50 == 0:
                print(f"  step {n // len(y)}/{len(train_dl)}  {n / (time.time() - t0):.0f} img/s", flush=True)
        acc, *_ = evaluate(model, val_dl, device)
        history.append({"epoch": epoch, "loss": total / n, "val_acc": acc, "seconds": time.time() - t0})
        print(f"epoch {epoch:>2}  loss {total / n:.4f}  val {acc:.4f}  {time.time() - t0:.0f}s", flush=True)
        if acc > best:
            best = acc
            torch.save({"model": args.model, "size": args.size, "targets": TARGETS, "state": model.state_dict()},
                       out / "best.pt")
    (out / "history.json").write_text(json.dumps(history, indent=2))
    print(f"best val accuracy {best:.4f}")


if __name__ == "__main__":
    main()
