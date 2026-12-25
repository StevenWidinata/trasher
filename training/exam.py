"""The exam: score models on held-out real-world photos (data/split2.csv).

Usage: python exam.py --split val --runs convnextv2_nano v2_tiny [--flip] [--save report/v2/exam.json]

"Balanced" is the mean of the per-truck recalls, so a source with 400 batteries
does not turn into a battery test. "Real" is the mean over the real-world
sources with Bower (phone photos, never trained on) counting half.
"""

from __future__ import annotations

import argparse
import csv
import json

import numpy as np
import timm
import torch
from PIL import Image
from torch.utils.data import DataLoader, Dataset

from threads import ThreadLoader
from train import HERE, TARGETS, eval_tf

# CORe50 is shown but not counted: only two trucks, filmed in the same rooms as its training part.
REAL = ["taco", "realwaste", "kaggle_real", "openimages"]


def rows2(split: str) -> list[dict]:
    with (HERE / "data/split2.csv").open() as f:
        rs = [r for r in csv.DictReader(f) if r["split"] == split]
    return [{**r, "source": "studio" if r["source"].startswith("studio") else r["source"]} for r in rs]


class Photos(Dataset):
    def __init__(self, items, tf):
        self.items, self.tf = items, tf

    def __len__(self):
        return len(self.items)

    def __getitem__(self, i):
        return self.tf(Image.open(HERE / self.items[i]["path"]).convert("RGB"))


def load(run: str):
    ck = torch.load(HERE / "runs" / run / "best.pt", map_location="cpu")
    m = timm.create_model(ck["model"], pretrained=False, num_classes=len(TARGETS))
    m.load_state_dict(ck["state"])
    return m.cuda().eval().to(memory_format=torch.channels_last), ck


def loader(items, size=224, workers=6, keep=False):
    return DataLoader(Photos(items, eval_tf(size)), batch_size=64, num_workers=workers, pin_memory=True, persistent_workers=keep)


@torch.no_grad()
def predict(models, items, size=224, flip=False, workers=6, dl=None) -> list[np.ndarray]:
    """Logits per model, reading every photo once. Pass a loader to reuse its workers."""
    dl = dl or loader(items, size, workers)
    out = [[] for _ in models]
    for x in dl:
        x = x.cuda(non_blocking=True).to(memory_format=torch.channels_last)
        with torch.autocast("cuda", dtype=torch.float16):
            for o, m in zip(out, models):
                y = m(x)
                if flip:
                    y = (y + m(x.flip(3))) / 2
                o.append(y.float().cpu().numpy())
    return [np.concatenate(o) for o in out]


def softmax(z):
    e = np.exp(z - z.max(1, keepdims=True))
    return e / e.sum(1, keepdims=True)


def score(items, logits, floor=0.6) -> dict:
    p = softmax(logits)
    pred, conf = p.argmax(1), p.max(1)
    src = np.array([r["source"] for r in items])
    tgt = np.array([TARGETS.index(r["target"]) if r["target"] in TARGETS else -1 for r in items])
    res = {"sources": {}}
    for s in sorted(set(src)):
        k = (src == s) & (tgt >= 0)
        if not k.any():
            continue
        ok = pred[k] == tgt[k]
        auto = conf[k] >= floor
        res["sources"][s] = {
            "photos": int(k.sum()), "accuracy": float(ok.mean()),
            # A truck with a handful of photos in a source would swing the mean by luck.
            "balanced": float(np.mean([ok[tgt[k] == t].mean() for t in set(tgt[k]) if (tgt[k] == t).sum() >= 10])),
            "auto": float(auto.mean()), "right_when_auto": float(ok[auto].mean()) if auto.any() else None,
        }
    b = {s: v["balanced"] for s, v in res["sources"].items()}
    others = [b[s] for s in REAL if s in b]
    res["real"] = 0.5 * b["bower"] + 0.5 * float(np.mean(others))
    k = (tgt >= 0) & (src != "studio")
    res["recall"] = {t: float((pred[k & (tgt == i)] == i).mean()) for i, t in enumerate(TARGETS)}
    none = tgt < 0
    res["none_left_alone"] = float((conf[none] < floor).mean()) if none.any() else None
    return res


def show(name, r) -> None:
    print(f"\n{name}: REAL {r['real']:.1%}   hands/faces left alone {r['none_left_alone']:.0%}")
    for s, v in r["sources"].items():
        print(f"  {s:12} {v['photos']:>5} photos  balanced {v['balanced']:.1%}  accuracy {v['accuracy']:.1%}"
              f"  sorts itself {v['auto']:.0%}, right {(v['right_when_auto'] or 0):.1%}")
    print("  recall on real photos: " + "  ".join(f"{t} {x:.0%}" for t, x in r["recall"].items()))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="val", choices=["val", "test"])
    ap.add_argument("--runs", nargs="+", required=True)
    ap.add_argument("--flip", action="store_true")
    ap.add_argument("--save")
    a = ap.parse_args()
    items = rows2(a.split)
    models = [load(r)[0] for r in a.runs]
    res = {}
    # Threads: on Windows, worker processes take over 1 GB each.
    dl = ThreadLoader(Photos(items, eval_tf(224)), 64, 8)
    for run, z in zip(a.runs, predict(models, items, flip=a.flip, dl=dl)):
        res[run] = score(items, z)
        show(run, res[run])
    if a.save:
        p = HERE / a.save
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
