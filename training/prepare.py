"""Map every source label to one of the 7 trucks, drop duplicate photos,
resize, and write a stratified train/val/test split.

Output: data/prepared/<target>/<source>_<label>_<n>.jpg and data/split.csv
"""

from __future__ import annotations

import csv
import random
import shutil
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image, ImageOps

HERE = Path(__file__).resolve().parent
RAW = HERE / "data" / "raw"
OUT = HERE / "data" / "prepared"
SPLIT = HERE / "data" / "split.csv"

TARGETS = ["organic", "plastic", "paper", "glass", "metal", "hazardous", "residual"]

# (source, source label) -> truck. Labels are matched in lower case.
MAPPING = {
    "garbage": {
        "biological": "organic",
        "plastic": "plastic",
        "paper": "paper",
        "cardboard": "paper",
        "glass": "glass",
        "metal": "metal",
        "battery": "hazardous",
        "trash": "residual",
        "clothes": "residual",
        "shoes": "residual",
    },
    "trashnet": {
        "plastic": "plastic",
        "paper": "paper",
        "cardboard": "paper",
        "glass": "glass",
        "metal": "metal",
        "trash": "residual",
    },
    "ewaste": None,  # every Open Images crop is e-waste
}

# Clothes and shoes would otherwise make residual mostly textiles.
CAP = {("garbage", "clothes"): 1400, ("garbage", "shoes"): 900}

SHORT_SIDE = 288
EXTS = {".jpg", ".jpeg", ".png"}


def collect() -> list[tuple[Path, str, str, str]]:
    items = []
    for source, mapping in MAPPING.items():
        base = RAW / source
        for path in sorted(base.rglob("*")):
            if path.suffix.lower() not in EXTS:
                continue
            label = path.parent.name.lower()
            if mapping is None:
                target = "hazardous"
            else:
                target = mapping.get(label)
                if target is None:
                    continue
            items.append((path, source, label, target))
    return items


def dhash(img: Image.Image) -> int:
    g = img.convert("L").resize((9, 8), Image.Resampling.BILINEAR)
    px = list(g.getdata())
    bits = 0
    for row in range(8):
        for col in range(8):
            bits = (bits << 1) | (px[row * 9 + col] > px[row * 9 + col + 1])
    return bits


def process(job: tuple[Path, Path]) -> int | None:
    src, dst = job
    try:
        img = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    except Exception:
        return None
    h = dhash(img)
    w0, h0 = img.size
    scale = SHORT_SIDE / min(w0, h0)
    if scale < 1:
        img = img.resize((round(w0 * scale), round(h0 * scale)), Image.Resampling.LANCZOS)
    dst.parent.mkdir(parents=True, exist_ok=True)
    img.save(dst, quality=92)
    return h


def main() -> None:
    rng = random.Random(42)
    shutil.rmtree(OUT, ignore_errors=True)
    items = collect()
    by_group: dict[tuple[str, str], list] = defaultdict(list)
    for it in items:
        by_group[(it[1], it[2])].append(it)
    kept = []
    for key, group in by_group.items():
        rng.shuffle(group)
        kept.extend(group[: CAP.get(key, len(group))])

    jobs = []
    for n, (path, source, label, target) in enumerate(kept):
        jobs.append((path, OUT / target / f"{source}_{label}_{n}.jpg"))
    with ProcessPoolExecutor() as pool:
        hashes = list(pool.map(process, jobs, chunksize=64))

    # Drop exact and near-exact duplicates (TrashNet overlaps the Garbage Dataset).
    seen: dict[int, str] = {}
    rows = []
    dupes = 0
    for (path, source, label, target), (_, dst), h in zip(kept, jobs, hashes):
        if h is None:
            continue
        if h in seen:
            dupes += 1
            dst.unlink(missing_ok=True)
            continue
        seen[h] = target
        rows.append({"path": dst.relative_to(HERE).as_posix(), "source": source, "label": label, "target": target})

    # Stratified 80/10/10 split per (target, source).
    strata: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in rows:
        strata[(r["target"], r["source"])].append(r)
    for group in strata.values():
        rng.shuffle(group)
        n = len(group)
        n_val, n_test = max(1, round(n * 0.1)), max(1, round(n * 0.1))
        for i, r in enumerate(group):
            r["split"] = "test" if i < n_test else "val" if i < n_test + n_val else "train"

    with SPLIT.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["path", "source", "label", "target", "split"])
        w.writeheader()
        w.writerows(rows)

    print(f"{len(rows)} images kept, {dupes} duplicates dropped")
    counts = Counter((r["target"], r["split"]) for r in rows)
    print(f"{'truck':<10} {'train':>6} {'val':>5} {'test':>5}")
    for t in TARGETS:
        print(f"{t:<10} {counts[(t, 'train')]:>6} {counts[(t, 'val')]:>5} {counts[(t, 'test')]:>5}")


if __name__ == "__main__":
    main()
