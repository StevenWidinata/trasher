"""Pick the thresholds for learning from corrections in the app.

The app keeps the embedding of every item you sort by hand or correct and
blends a k-nearest-neighbour vote over them with the model's own scores
(src/learn/knn.ts). This script measures, on held-out test photos:

1. How similar two embeddings are for: two views of the same photo (a
   stand-in for a second webcam shot of the same item), two photos of the
   same truck, and two photos of different trucks.
2. What the blend does: every test photo the model gets wrong is "corrected"
   once, then a new view of each photo is classified with that memory. It
   counts mistakes fixed and correct answers broken.

Usage:
    .venv/Scripts/python calibrate_knn.py [--views 2] [--out report/knn.json]
"""

from __future__ import annotations

import argparse
import csv
import json
import random
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image
from torchvision import transforms as T

HERE = Path(__file__).parent

# A second shot of an item: different framing, light and angle.
SHOT = T.Compose([
    T.RandomResizedCrop(224, scale=(0.55, 1.0), ratio=(0.85, 1.18)),
    T.RandomHorizontalFlip(),
    T.RandomRotation(15),
    T.ColorJitter(0.3, 0.3, 0.25, 0.03),
])
PLAIN = T.Compose([T.Resize(224), T.CenterCrop(224)])

# Must match src/learn/knn.ts.
K = 5
TEMP = 0.01


def to_input(img: Image.Image) -> np.ndarray:
    a = np.asarray(img.convert("RGB"), dtype=np.float32) / 255.0
    return a.transpose(2, 0, 1)


def embed(session: ort.InferenceSession, images: list[Image.Image], batch: int = 32):
    probs, embs = [], []
    for i in range(0, len(images), batch):
        x = np.stack([to_input(im) for im in images[i : i + batch]])
        logits, emb = session.run(["logits", "embedding"], {"image": x})
        e = np.exp(logits - logits.max(1, keepdims=True))
        probs.append(e / e.sum(1, keepdims=True))
        embs.append(emb / np.linalg.norm(emb, axis=1, keepdims=True))
    return np.concatenate(probs), np.concatenate(embs)


def blend(probs, emb, mem_emb, mem_lab, n_cls, lo, hi, alpha_max, temp=TEMP):
    """Same maths as src/learn/knn.ts, vectorised over queries."""
    out = probs.copy()
    if len(mem_emb) == 0:
        return out
    sims = emb @ mem_emb.T
    for q in range(len(emb)):
        idx = np.argsort(-sims[q])[:K]
        top = sims[q, idx]
        if top[0] < lo:
            continue
        w = np.exp((top - top[0]) / temp) * (top >= lo)
        vote = np.zeros(n_cls)
        np.add.at(vote, mem_lab[idx], w)
        vote /= vote.sum()
        alpha = alpha_max * min(1.0, (top[0] - lo) / (hi - lo))
        out[q] = (1 - alpha) * probs[q] + alpha * vote
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--photos", type=int, default=900)
    ap.add_argument("--views", type=int, default=2, help="new shots per photo")
    ap.add_argument("--out", default="report/knn.json")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--temp", type=float, default=TEMP, help="vote sharpness")
    args = ap.parse_args()
    random.seed(args.seed)
    np.random.seed(args.seed)

    labels = json.loads((HERE / "export" / args.run / "meta.json").read_text())["labels"]
    cls = {name: i for i, name in enumerate(labels)}
    # Real-world photos the model did not train on.
    rows = [r for r in csv.DictReader(open(HERE / "data/split2.csv"))
            if r["split"] == "val" and r["target"] in cls and r["source"] != "core50" and not r["source"].startswith("studio")]
    rows = random.sample(rows, min(args.photos, len(rows)))
    paths = [HERE / r["path"] for r in rows]
    y = np.array([cls[r["target"]] for r in rows])
    print(f"{len(rows)} test photos")

    # The "first shot" (what got corrected) and later shots of the same item.
    cache = HERE / f"data/knn_cache_{args.run}_n{args.photos}_s{args.seed}_v{args.views}.npz"
    if cache.exists():
        z = np.load(cache)
        p0, e0 = z["p0"], z["e0"]
        shots = [(z[f"p{i + 1}"], z[f"e{i + 1}"]) for i in range(args.views)]
    else:
        session = ort.InferenceSession(str(HERE / "export" / args.run / "trasher.fp32.onnx"), providers=["CPUExecutionProvider"])
        originals = [Image.open(p).convert("RGB") for p in paths]
        p0, e0 = embed(session, [SHOT(im) for im in originals])
        shots = [embed(session, [SHOT(im) for im in originals]) for _ in range(args.views)]
        arrays = {"p0": p0, "e0": e0}
        for i, (p, e) in enumerate(shots):
            arrays[f"p{i + 1}"], arrays[f"e{i + 1}"] = p, e
        np.savez(cache, **arrays)
    print("embedded")

    # 1. Similarity distributions.
    same_item = np.concatenate([np.sum(e0 * e, axis=1) for _, e in shots])
    n = len(rows)
    a, b = np.random.randint(0, n, 20000), np.random.randint(0, n, 20000)
    keep = a != b
    a, b = a[keep], b[keep]
    pair = np.sum(e0[a] * e0[b], axis=1)
    same_cls = pair[y[a] == y[b]]
    diff_cls = pair[y[a] != y[b]]

    def q(v):
        return {f"p{p}": round(float(np.percentile(v, p)), 3) for p in (1, 5, 25, 50, 75, 95, 99)}

    sims = {"same_item": q(same_item), "same_truck": q(same_cls), "different_truck": q(diff_cls)}
    for k, v in sims.items():
        print(f"{k:16s} {v}")

    # 2. Corrections: memory = first shot of every photo the model got wrong,
    # plus every photo it was unsure about (the app asks for those).
    floor = 0.6
    wrong0 = (p0.argmax(1) != y) | (p0.max(1) < floor)
    mem_emb, mem_lab = e0[wrong0], y[wrong0]
    print(f"memory: {wrong0.sum()} corrected or hand-picked first shots")

    results = []
    # The embedding clusters tightly by truck (same truck: median 0.83, a new
    # shot of the same item: median 0.995), so only very close matches may vote.
    for lo, hi, amax in [
        (0.80, 0.90, 0.85),
        (0.85, 0.92, 0.85),
        (0.90, 0.95, 0.85),
        (0.92, 0.96, 0.85),
        (0.95, 0.98, 0.85),
        (0.96, 0.985, 0.85),
        (0.97, 0.99, 0.85),
        (0.975, 0.99, 0.85),
        (0.98, 0.99, 0.85),
        (0.98, 0.995, 0.9),
        (0.985, 0.995, 0.9),
        (0.99, 0.997, 0.9),
    ]:
        fixed = broken = base_ok = new_ok = auto = 0
        total = 0
        for p, e in shots:
            out = blend(p, e, mem_emb, mem_lab, len(labels), lo, hi, amax, args.temp)
            before = p.argmax(1) == y
            after = out.argmax(1) == y
            base_ok += before.sum()
            new_ok += after.sum()
            fixed += (~before & after).sum()
            broken += (before & ~after).sum()
            auto += (out.max(1) >= floor).sum()
            total += len(y)
        # The items that were corrected: are their next shots right now?
        rep_fixed = rep_total = 0
        for p, e in shots:
            out = blend(p[wrong0], e[wrong0], mem_emb, mem_lab, len(labels), lo, hi, amax, args.temp)
            rep_fixed += (out.argmax(1) == y[wrong0]).sum()
            rep_total += wrong0.sum()
        r = {
            "lo": lo, "hi": hi, "alpha_max": amax,
            "accuracy_before": round(float(base_ok / total), 4),
            "accuracy_after": round(float(new_ok / total), 4),
            "fixed": int(fixed), "broken": int(broken),
            "corrected_items_right_next_time": round(float(rep_fixed / max(1, rep_total)), 3),
            "corrected_items_right_before": round(
                float(np.mean([(p[wrong0].argmax(1) == y[wrong0]).mean() for p, _ in shots])), 3
            ),
            "sorted_without_asking": round(float(auto / total), 4),
        }
        results.append(r)
        print(r)

    out = HERE / args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"k": K, "temp": args.temp, "similarity": sims, "blend": results}, indent=2))
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
