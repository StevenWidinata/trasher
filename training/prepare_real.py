"""Build the version 2 dataset: the old studio photos plus real-world ones.

One rule book maps every source label to a truck, following the examples the
app shows (tissues and ceramics are residual, cartons are paper). Labels whose
material is uncertain are left out. "none" marks hands, faces and people: no
truck, the model learns to be unsure about them.

Splits
  train  what the model learns from
  val    picks between models and epochs
  test   scored once, at the end
All crops of one photo stay in one split. Bower is never trained on. Any
training photo that looks like a val or test photo is dropped.

Output: data/prepared2/ and data/split2.csv

Usage: python prepare_real.py <source> ...   # crop these sources (several processes can run side by side)
       python prepare_real.py                # then merge, drop near-duplicates and write the split
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import random
import sys
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
from PIL import Image, ImageOps

from prepare import dhash

HERE = Path(__file__).resolve().parent
RAW = HERE / "data" / "raw2"
OUT = HERE / "data" / "prepared2"
SIDE = 320

TACO = {
    "plastic": ["Plastic film", "Clear plastic bottle", "Other plastic", "Other plastic wrapper", "Plastic bottle cap",
                "Plastic straw", "Disposable plastic cup", "Plastic lid", "Single-use carrier bag", "Other plastic bottle",
                "Crisp packet", "Disposable food container", "Plastic utensils", "Garbage bag", "Spread tub",
                "Squeezable tube", "Other plastic container", "Six pack rings", "Tupperware", "Polypropylene bag",
                "Other plastic cup"],
    "metal": ["Drink can", "Pop tab", "Metal bottle cap", "Aluminium foil", "Food Can", "Scrap metal", "Aerosol", "Metal lid"],
    "glass": ["Broken glass", "Glass bottle", "Glass cup", "Glass jar"],
    "paper": ["Other carton", "Normal paper", "Corrugated carton", "Drink carton", "Meal carton", "Paper bag",
              "Magazine paper", "Wrapping paper", "Egg carton", "Toilet tube", "Pizza box"],
    "residual": ["Cigarette", "Styrofoam piece", "Tissues", "Foam food container", "Foam cup", "Shoe", "Rope & strings"],
    "organic": ["Food waste"],
    "hazardous": ["Battery"],
}
TACO = {name: target for target, names in TACO.items() for name in names}
TACO_CAP = {"Cigarette": 200, "Plastic film": 300}

REALWASTE = {"Cardboard": "paper", "Food Organics": "organic", "Glass": "glass", "Metal": "metal",
             "Miscellaneous Trash": "residual", "Paper": "paper", "Plastic": "plastic", "Textile Trash": "residual",
             "Vegetation": "organic"}

BOWER = {"Electronic Waste": "hazardous", "Hazardous Waste": "hazardous", "Metal": "metal"}

# Household set: (sub-collection, class id) -> truck, chosen by looking at samples of each.
FLEX, GLASS, HARD, METAL, OTHER, PET, PAPER, CUPS, RIGID = map(str, range(9))
HOUSEHOLD = {
    ("bottle-detection-s7emv", PET): "plastic", ("bottle-detection-s7emv", RIGID): "plastic", ("bottle-xi4fh", PET): "plastic",
    ("cardboard-tnvsi-lm77c", PAPER): "paper", ("cups-etvjr", CUPS): "plastic", ("cups-etvjr", GLASS): "glass",
    ("glass-bottle-rxvbe", GLASS): "glass", ("glass-vy7tl", GLASS): "glass", ("household-waste-mhpzv", GLASS): "glass",
    ("household-waste-mhpzv", PET): "plastic", ("household-waste-mhpzv", RIGID): "plastic",
    ("metal-oajyy", METAL): "metal", ("metal-waste", METAL): "metal", ("metal-wswbj-xetmc", METAL): "metal",
    ("paper-f8wsl-mqq4t", PAPER): "paper", ("pet-1zsdc-sltnf", PET): "plastic", ("plastic-bag-act4g", FLEX): "plastic",
    ("styrofoam-l0ihw", OTHER): "residual", ("tetrapak-xczol", OTHER): "paper", ("yolov7-trash-dataset", PET): "plastic",
    ("yolov7-trash-dataset", PAPER): "paper",
}
HOUSEHOLD_CAP = 450

BANGLADESH = {"0": "paper", "1": "plastic", "2": "plastic", "3": "plastic"}

# Kaggle "Recyclable and Household Waste" (30 classes), as repackaged in TrashBusters/combined.
KAGGLE = {
    "aerosol_cans": "metal", "aluminum_food_cans": "metal", "aluminum_soda_cans": "metal", "steel_food_cans": "metal",
    "cardboard_boxes": "paper", "cardboard_packaging": "paper", "magazines": "paper", "newspaper": "paper", "office_paper": "paper", "paper_cups": "paper",
    "clothing": "residual", "shoes": "residual", "styrofoam_cups": "residual", "styrofoam_food_containers": "residual",
    "coffee_grounds": "organic", "eggshells": "organic", "food_waste": "organic", "tea_bags": "organic",
    "disposable_plastic_cutlery": "plastic", "plastic_cup_lids": "plastic", "plastic_detergent_bottles": "plastic",
    "plastic_food_containers": "plastic", "plastic_shopping_bags": "plastic", "plastic_soda_bottles": "plastic",
    "plastic_straws": "plastic", "plastic_trash_bags": "plastic", "plastic_water_bottles": "plastic",
    "glass_beverage_bottles": "glass", "glass_cosmetic_containers": "glass", "glass_food_jars": "glass",
}

# Tricascade, from the same repackaged set. Animals and building rubble are left out.
TRICASCADE = {
    "A_Foods": "organic", "C_Cardboard": "paper", "D_Newspaper": "paper", "E_Paper Cups": "paper", "F_Papers": "paper",
    "G_Brown Glass": "glass", "I_Green Glass": "glass", "J_White Glass": "glass", "H_Porcelin": "residual",
    "K_Beverage Cans": "metal", "M_Metal Containers": "metal", "N_Plastic Bag": "plastic", "O_Plastic Bottle": "plastic",
    "Q_Plastic Containers": "plastic", "R_Plastic Cups": "plastic", "S_Tetra Pak": "paper", "V_Gloves": "residual",
    "W_Masks": "residual", "X_Bandai": "residual", "Y_Medicine and Medicine Strip": "hazardous", "Z_A_Diaper": "residual",
}
TRICASCADE_CAP = 900


def pick(key: str, val: float = 0.12, test: float = 0.12) -> str:
    """The same photo always lands in the same split."""
    x = int(hashlib.md5(key.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    return "test" if x < test else "val" if x < test + val else "train"


def square(img: Image.Image, box, pad: float) -> Image.Image | None:
    """A square around the box with some of the scene, moved inside the photo where it would stick out."""
    x, y, w, h = box
    if max(w, h) < 48 or min(w, h) < 14:
        return None
    side = min(max(w, h) * pad, *img.size)
    left = min(max(0, x + w / 2 - side / 2), img.width - side)
    top = min(max(0, y + h / 2 - side / 2), img.height - side)
    return img.crop((round(left), round(top), round(left + side), round(top + side)))


def work(job):
    """job: image (path or bytes), [(box or None, out path, meta)]. Returns rows with their hash."""
    src, crops = job
    rows = []
    try:
        img = Image.open(io.BytesIO(src) if isinstance(src, bytes) else src)
        img = ImageOps.exif_transpose(img).convert("RGB")
    except Exception:
        return rows
    for box, out, meta in crops:
        c = square(img, box, 1.25) if box else img.copy()
        if c is None:
            continue
        if min(c.size) > SIDE:
            s = SIDE / min(c.size)
            c = c.resize((round(c.width * s), round(c.height * s)), Image.Resampling.LANCZOS)
        out = OUT / meta["target"] / out
        out.parent.mkdir(parents=True, exist_ok=True)
        c.save(out, quality=90)
        rows.append({**meta, "path": out.relative_to(HERE).as_posix(), "hash": dhash(c)})
    return rows


def meta(source, label, target, split):
    return {"source": source, "label": label, "target": target, "split": split}


def taco():
    d = json.loads((RAW / "taco/x/annotations.json").read_text())
    names = {c["id"]: c["name"] for c in d["categories"]}
    by = defaultdict(list)
    seen = Counter()
    anns = d["annotations"]
    random.Random(0).shuffle(anns)
    for a in anns:
        n = names[a["category_id"]]
        if n not in TACO or seen[n] >= TACO_CAP.get(n, 10**9):
            continue
        seen[n] += 1
        by[a["image_id"]].append((a, n))
    for im in d["images"]:
        if by[im["id"]]:
            sp = pick("taco" + im["file_name"])
            yield str(RAW / "taco/x/images" / im["file_name"]), [
                (a["bbox"], f"taco_{a['id']}.jpg", meta("taco", n, TACO[n], sp)) for a, n in by[im["id"]]]


def realwaste():
    for p in sorted((RAW / "realwaste").rglob("*.jpg")):
        label = p.stem.rsplit("_", 1)[0]
        yield str(p), [(None, f"realwaste_{p.stem.replace(' ', '_')}.jpg", meta("realwaste", label, REALWASTE[label], pick(p.stem)))]


def bower():
    d = pq.read_table(RAW / "bower/data/train-00000-of-00001.parquet").to_pylist()
    by = defaultdict(list)
    for i, r in enumerate(d):
        by[r["image_id"]].append((i, r))
    for image_id, rs in by.items():
        sp = pick("bower" + str(image_id), 0.5, 0.5)
        crops = []
        for i, r in rs:
            m = r["material"] or ""
            if r["object"] == "Lid/Cap":
                continue  # the crop shows the jar it sits on, which is often another material
            t = BOWER.get(m) or ("paper" if m.startswith("Fiber") or r["object"] == "Aseptic Flat Top Carton" else
                                 "glass" if m.startswith("Glass") else "plastic" if m.startswith("Plastic") else None)
            if t:
                crops.append(([r["x1"], r["y1"], r["x2"] - r["x1"], r["y2"] - r["y1"]], f"bower_{i}.jpg", meta("bower", f"{m}/{r['object']}", t, sp)))
        if crops:
            yield rs[0][1]["image"]["bytes"], crops


def yolo_box(v, w, h):
    v = [float(x) for x in v]
    if len(v) > 4:
        xs, ys = v[::2], v[1::2]
        return [min(xs) * w, min(ys) * h, (max(xs) - min(xs)) * w, (max(ys) - min(ys)) * h]
    return [(v[0] - v[2] / 2) * w, (v[1] - v[3] / 2) * h, v[2] * w, v[3] * h]


def yolo(source, images, labels, rule, cap):
    files = sorted(Path(labels).glob("*.txt"))
    random.Random(0).shuffle(files)
    seen = Counter()
    for f in files:
        rows = [ln.split() for ln in f.read_text().splitlines() if ln.strip()]
        crops = []
        for k, r in enumerate(rows[:3]):  # piles of the same thing teach little after three
            key = rule(f.stem, r[0])
            if not key or seen[key] >= cap:
                continue
            crops.append((key, r[1:], k))
        if not crops:
            continue
        p = Path(images) / f"{f.stem}.jpg"
        try:
            w, h = Image.open(p).size
        except Exception:
            continue
        for key, *_ in crops:
            seen[key] += 1
        # These sets hold several augmented copies per photo, so none of them may sit in the exam.
        yield str(p), [(yolo_box(v, w, h), f"{source}_{f.stem[:60]}_{k}.jpg", meta(source, key[0], key[1], "train")) for key, v, k in crops]


def household():
    r = RAW / "household/x/datasets"

    def rule(stem, c):
        sub = stem.split("_")[0]
        t = HOUSEHOLD.get((sub, c))
        return (f"{sub}/{c}", t) if t else None

    yield from yolo("household", r / "images/data", r / "labels/data", rule, HOUSEHOLD_CAP)


def bangladesh():
    r = RAW / "bangladesh/x"
    for s in ("train", "val", "test"):
        yield from yolo("bangladesh", r / s / "images", r / s / "labels", lambda _, c: (c, BANGLADESH[c]), 700)


def combined():
    n = 0
    seen = Counter()
    for f in sorted((RAW / "combined/data").glob("*.parquet")):
        q = pq.ParquetFile(f)
        for b in q.iter_batches(256):
            for r in b.to_pylist():
                lab = r["original_label"]
                n += 1
                if r["source_dataset"] == "tricascade" and lab in TRICASCADE and seen[lab] < TRICASCADE_CAP:
                    seen[lab] += 1
                    yield r["image"]["bytes"], [(None, f"tricascade_{lab[0]}_{n}.jpg", meta("tricascade", lab, TRICASCADE[lab], "train"))]
                if r["source_dataset"] != "household_garbage":
                    continue
                real = r["image_context"] == "real_world"
                # Only the real scenes are exam material.
                sp = pick(f"kaggle{lab}{n}") if real else "train"
                yield r["image"]["bytes"], [(None, f"kaggle_{lab}_{n}.jpg", meta("kaggle_real" if real else "kaggle_studio", lab, KAGGLE[lab], sp))]


def core50():
    # Split by object: a can seen in training never shows up in the exam.
    for p in sorted((RAW / "core50").glob("C_*.png")):
        o = int(p.stem.split("_")[2])
        if not 16 <= o <= 25:
            continue
        sp = {4: "val", 0: "test"}.get(o % 5, "train")
        yield str(p), [(None, f"core50_{p.stem}.jpg", meta("core50", f"o{o}", "hazardous" if o <= 20 else "metal", sp))]


def openimages():
    for p in sorted((RAW / "openimages").rglob("*.jpg")):
        yield str(p), [(None, f"oi_{p.parent.name}_{p.stem}.jpg",
                        meta("openimages", p.parent.name, p.parent.parent.name, pick(p.stem.split("_")[0], 0.1, 0.1)))]


# Shapes each material really comes in; other pairs ("glass bag") are tagging mistakes.
FACTS = {
    "glass": {"bottle", "jar", "pot"},
    "metal": {"can", "tin", "food-can", "drink-can", "box", "tube", "tray", "aerosol"},
    "paper": {"box", "brick", "carton", "bag", "packet", "sachet"},
    "plastic": {"bottle", "bag", "packet", "sachet", "wrapper", "film", "pot", "tub", "tray", "tube", "jar", "container", "cup", "box"},
}


def openfacts():
    for p in sorted((RAW / "openfacts").rglob("*.jpg")):
        shape, truck = p.stem.split("_")[0], p.parent.name
        if shape in FACTS[truck]:
            yield str(p), [(None, f"facts_{p.stem}.jpg", meta("openfacts", shape, truck, "train"))]


SOURCES = {f.__name__: f for f in (bower, taco, realwaste, household, bangladesh, combined, core50, openimages, openfacts)}


def build(name: str) -> None:
    """Crop one source and save its rows, so sources can run side by side."""
    rows, batch = [], []
    with ProcessPoolExecutor(3) as pool:

        def flush():
            for r in pool.map(work, batch, chunksize=16):
                rows.extend(r)
            batch.clear()

        # In batches, so image bytes do not pile up in memory.
        for job in SOURCES[name]():
            batch.append(job)
            if len(batch) == 1000:
                flush()
        flush()
    (HERE / "data/rows").mkdir(exist_ok=True)
    (HERE / f"data/rows/{name}.json").write_text(json.dumps(rows))
    print(name, len(rows), flush=True)


def main() -> None:
    if len(sys.argv) > 1:
        for name in sys.argv[1:]:
            build(name)
        return
    rows = []
    for name in SOURCES:
        rows += json.loads((HERE / f"data/rows/{name}.json").read_text())

    # The old studio photos keep their old split.
    with (HERE / "data/split.csv").open() as f:
        old = [{**r, "source": "studio_" + r["source"]} for r in csv.DictReader(f)]
    with ProcessPoolExecutor(10) as pool:
        for r, h in zip(old, pool.map(hash_file, [r["path"] for r in old], chunksize=64)):
            r["hash"] = h
    rows += old

    # Leakage: drop training photos that nearly match an exam photo (3 of 64 bits), and exact repeats in training.
    exam = np.array([r["hash"] for r in rows if r["split"] != "train"], dtype=np.uint64)
    kept, seen, leaks, dupes = [], set(), 0, 0
    for r in rows:
        if r["split"] == "train":
            if r["hash"] in seen:
                dupes += 1
                continue
            seen.add(r["hash"])
            if int(np.bitwise_count(exam ^ np.uint64(r["hash"])).min()) <= 3:
                leaks += 1
                continue
        kept.append(r)
    print(f"{len(kept)} kept, {dupes} repeats and {leaks} near-matches of exam photos dropped")

    with (HERE / "data/split2.csv").open("w", newline="") as f:
        w = csv.DictWriter(f, ["path", "source", "label", "target", "split"], extrasaction="ignore")
        w.writeheader()
        w.writerows(kept)
    n = Counter((r["split"], r["source"], r["target"]) for r in kept)
    targets = ["organic", "plastic", "paper", "glass", "metal", "hazardous", "residual", "none"]
    for sp in ("train", "val", "test"):
        print(f"\n{sp:16}" + "".join(f"{t[:7]:>8}" for t in targets))
        for s in sorted({k[1] for k in n if k[0] == sp}):
            print(f"{s:16}" + "".join(f"{n[(sp, s, t)] or '-':>8}" for t in targets))


def hash_file(path: str) -> int:
    return dhash(Image.open(HERE / path).convert("RGB"))


if __name__ == "__main__":
    main()
