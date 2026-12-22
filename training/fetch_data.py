"""Download the training data into training/data/raw.

Sources (all allow this use; images are never committed to the repo):
  garbage   Garbage Dataset, 10 classes, 19,762 images. MIT.
            https://huggingface.co/datasets/Dhurgananth/waste-garbage-management-dataset
  trashnet  TrashNet (resized), 6 classes, ~2,500 images. MIT.
            https://huggingface.co/datasets/garythung/trashnet
  ewaste    Crops of small electronics from Open Images V7 validation + test
            splits. Images CC BY 2.0, annotations CC BY 4.0.
            https://storage.googleapis.com/openimages/web/index.html

Usage: python fetch_data.py [--ewaste-per-class 220]
"""

from __future__ import annotations

import argparse
import csv
import io
import shutil
import subprocess
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from huggingface_hub import hf_hub_download
from PIL import Image

ROOT = Path(__file__).resolve().parent / "data" / "raw"

# Open Images classes that belong in the e-waste truck.
EWASTE_CLASSES = {
    "/m/050k8": "mobile_phone",
    "/m/01c648": "laptop",
    "/m/0bh9flk": "tablet",
    "/m/01m2v": "keyboard",
    "/m/020lf": "computer_mouse",
    "/m/0qjjc": "remote_control",
    "/m/01b7fy": "headphones",
    "/m/0h8l4fh": "light_bulb",
    "/m/024d2": "calculator",
    "/m/0dv5r": "camera",
    "/m/01kb5b": "flashlight",
    "/m/0h8lkj8": "corded_phone",
    "/m/0hg7b": "microphone",
}
OI_ANNOTATIONS = {
    "validation": "https://storage.googleapis.com/openimages/v5/validation-annotations-bbox.csv",
    "test": "https://storage.googleapis.com/openimages/v5/test-annotations-bbox.csv",
}
OI_IMAGE = "https://open-images-dataset.s3.amazonaws.com/{split}/{image_id}.jpg"


def fetch_garbage() -> None:
    dest = ROOT / "garbage"
    if dest.exists() and any(dest.rglob("*.jpg")):
        print("garbage: already there")
        return
    print("garbage: cloning (~0.8 GB, needs git-lfs)")
    # A git clone fetches LFS files in bulk; the per-file HTTP API is
    # rate-limited to a few files a second for anonymous use.
    subprocess.run(
        ["git", "clone", "--depth", "1",
         "https://huggingface.co/datasets/Dhurgananth/waste-garbage-management-dataset", str(dest)],
        check=True,
    )


def fetch_trashnet() -> None:
    dest = ROOT / "trashnet"
    if dest.exists() and any(dest.rglob("*.jpg")):
        print("trashnet: already there")
        return
    print("trashnet: downloading (~43 MB)")
    zpath = hf_hub_download("garythung/trashnet", "dataset-resized.zip", repo_type="dataset")
    with zipfile.ZipFile(zpath) as z:
        z.extractall(dest)
    shutil.rmtree(dest / "__MACOSX", ignore_errors=True)


def _crop_one(job: tuple[str, str, list[float], Path]) -> bool:
    split, image_id, box, out = job
    if out.exists():
        return True
    try:
        r = requests.get(OI_IMAGE.format(split=split, image_id=image_id), timeout=30)
        r.raise_for_status()
        img = Image.open(io.BytesIO(r.content)).convert("RGB")
    except Exception:
        return False
    w, h = img.size
    x0, x1, y0, y1 = box
    # Pad the box 12% each side, then square it, so the crop looks like an
    # item held up in the scan square.
    bw, bh = (x1 - x0) * w, (y1 - y0) * h
    cx, cy = (x0 + x1) / 2 * w, (y0 + y1) / 2 * h
    side = max(bw, bh) * 1.24
    left, top = max(0, cx - side / 2), max(0, cy - side / 2)
    right, bottom = min(w, cx + side / 2), min(h, cy + side / 2)
    crop = img.crop((int(left), int(top), int(right), int(bottom)))
    crop.thumbnail((384, 384))
    out.parent.mkdir(parents=True, exist_ok=True)
    crop.save(out, quality=90)
    return True


def fetch_ewaste(per_class: int) -> None:
    dest = ROOT / "ewaste"
    jobs: list[tuple[str, str, list[float], Path]] = []
    counts = {name: 0 for name in EWASTE_CLASSES.values()}
    for split, url in OI_ANNOTATIONS.items():
        print(f"ewaste: reading Open Images {split} boxes")
        text = requests.get(url, timeout=300).text
        for row in csv.DictReader(io.StringIO(text)):
            name = EWASTE_CLASSES.get(row["LabelName"])
            if not name or counts[name] >= per_class:
                continue
            # Single, real, mostly visible objects that fill a fair part of the photo.
            if row["IsGroupOf"] == "1" or row["IsDepiction"] == "1" or row["IsInside"] == "1":
                continue
            box = [float(row[k]) for k in ("XMin", "XMax", "YMin", "YMax")]
            if (box[1] - box[0]) * (box[3] - box[2]) < 0.04:
                continue
            counts[name] += 1
            out = dest / name / f"{row['ImageID']}_{counts[name]}.jpg"
            jobs.append((split, row["ImageID"], box, out))
    print(f"ewaste: cropping {len(jobs)} items: {counts}")
    with ThreadPoolExecutor(16) as pool:
        ok = sum(pool.map(_crop_one, jobs))
    print(f"ewaste: {ok}/{len(jobs)} saved")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ewaste-per-class", type=int, default=220)
    args = ap.parse_args()
    ROOT.mkdir(parents=True, exist_ok=True)
    fetch_garbage()
    fetch_trashnet()
    fetch_ewaste(args.ewaste_per_class)


if __name__ == "__main__":
    main()
