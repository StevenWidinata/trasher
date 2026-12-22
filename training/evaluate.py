"""Score a trained run on the held-out test split.

Usage: python evaluate.py --run convnextv2_nano
Writes report/<run>/report.md, report.json and confusion.png
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import timm
import torch
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support
from torch.utils.data import DataLoader

from train import HERE, TARGETS, Items, eval_tf, evaluate, rows

NAMES = {
    "organic": "Organic", "plastic": "Plastic", "paper": "Paper", "glass": "Glass",
    "metal": "Metal", "hazardous": "E-waste & hazardous", "residual": "Residual",
}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    args = ap.parse_args()

    ckpt = torch.load(HERE / "runs" / args.run / "best.pt", map_location="cpu")
    model = timm.create_model(ckpt["model"], pretrained=False, num_classes=len(TARGETS))
    model.load_state_dict(ckpt["state"])
    model.cuda().eval()
    params = sum(p.numel() for p in model.parameters())

    items = rows("test")
    dl = DataLoader(Items(items, eval_tf(ckpt["size"])), batch_size=96, num_workers=6)
    acc, _, _, _ = evaluate(model, dl, "cuda")
    acc_tta, preds, labels, probs = evaluate(model, dl, "cuda", tta=True)

    p, r, f1, support = precision_recall_fscore_support(labels, preds, labels=range(len(TARGETS)), zero_division=0)
    cm = confusion_matrix(labels, preds, labels=range(len(TARGETS)))

    by_source: dict[str, list[int]] = defaultdict(list)
    for item, pr, lb in zip(items, preds, labels):
        by_source[item["source"]].append(int(pr == lb))

    # How often the station would act on its own at the app's 0.6 confidence floor.
    conf = np.array([max(x) for x in probs])
    correct = np.array(preds) == np.array(labels)
    auto = conf >= 0.6
    auto_rate, auto_acc = float(auto.mean()), float(correct[auto].mean())

    out = HERE / "report" / args.run
    out.mkdir(parents=True, exist_ok=True)

    fig, ax = plt.subplots(figsize=(7.5, 6.5), dpi=150)
    norm = cm / cm.sum(1, keepdims=True)
    ax.imshow(norm, cmap="Greys", vmin=0, vmax=1)
    labels_txt = [NAMES[t] for t in TARGETS]
    ax.set_xticks(range(len(TARGETS)), labels_txt, rotation=35, ha="right")
    ax.set_yticks(range(len(TARGETS)), labels_txt)
    ax.set_xlabel("Predicted truck")
    ax.set_ylabel("Correct truck")
    for i in range(len(TARGETS)):
        for j in range(len(TARGETS)):
            if cm[i, j]:
                ax.text(j, i, cm[i, j], ha="center", va="center", fontsize=8,
                        color="white" if norm[i, j] > 0.5 else "#333")
    ax.set_title(f"{args.run}: test split, {len(labels)} photos")
    fig.tight_layout()
    fig.savefig(out / "confusion.png")

    report = {
        "run": args.run,
        "model": ckpt["model"],
        "params_millions": round(params / 1e6, 2),
        "test_images": len(labels),
        "accuracy": round(acc, 4),
        "accuracy_with_flip_tta": round(acc_tta, 4),
        "auto_sort_rate_at_0.6": round(auto_rate, 4),
        "accuracy_when_auto_sorting": round(auto_acc, 4),
        "per_class": {
            t: {"precision": round(float(p[i]), 4), "recall": round(float(r[i]), 4), "f1": round(float(f1[i]), 4),
                "test_images": int(support[i])}
            for i, t in enumerate(TARGETS)
        },
        "per_source_accuracy": {s: round(sum(v) / len(v), 4) for s, v in by_source.items()},
    }
    (out / "report.json").write_text(json.dumps(report, indent=2))

    lines = [
        f"# Test report: {args.run}",
        "",
        f"Model `{ckpt['model']}`, {report['params_millions']}M parameters, input {ckpt['size']}px.",
        f"Scored on {len(labels)} held-out photos the model never saw in training.",
        "",
        f"- Accuracy: **{acc:.1%}** (with flip test-time augmentation: {acc_tta:.1%})",
        f"- At the app's 0.6 confidence floor it sorts {auto_rate:.1%} of items on its own, "
        f"and is right {auto_acc:.1%} of those times. The rest are handed to the person.",
        "",
        "| Truck | Precision | Recall | F1 | Test photos |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for t in TARGETS:
        c = report["per_class"][t]
        lines.append(f"| {NAMES[t]} | {c['precision']:.1%} | {c['recall']:.1%} | {c['f1']:.1%} | {c['test_images']} |")
    lines += ["", "| Source | Accuracy |", "| --- | ---: |"]
    lines += [f"| {s} | {a:.1%} |" for s, a in report["per_source_accuracy"].items()]
    lines += ["", "![Confusion matrix](confusion.png)", ""]
    (out / "report.md").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
