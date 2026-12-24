"""Download the real-world photos (phone cameras, streets, landfill, hand-held) into data/raw2.

Run one source per process so they download side by side:
  python fetch_real.py bower|household|combined|bangladesh|taco|core50|realwaste|openimages|openfacts

Licences: bower and combined MIT, household Apache-2.0 (as published), bangladesh, taco,
core50 and realwaste CC BY 4.0, Open Images photos CC BY 2.0 / boxes CC BY 4.0,
Open Food/Beauty Facts photos CC BY-SA 3.0.
"""

from __future__ import annotations

import csv
import io
import random
import subprocess
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from huggingface_hub import snapshot_download
from PIL import Image

ROOT = Path(__file__).resolve().parent / "data" / "raw2"
HUB = {
    "bower": "BowerApp/bower-waste-annotations",
    "household": "pradanaadn/household-waste",
    "bangladesh": "berkimren/bangladesh-recyclable-waste-yolo",
    "combined": "TrashBusters/combined",
    "taco": "berkimren/taco-litter-exif-fixed-coco",
}

# Open Images class -> (truck or "none", most crops to take). Only classes
# whose material is certain: "Bottle", say, could be glass or plastic.
OPEN_IMAGES = {
    "Mobile phone": ("hazardous", 700), "Laptop": ("hazardous", 300), "Tablet computer": ("hazardous", 250),
    "Computer keyboard": ("hazardous", 300), "Computer mouse": ("hazardous", 450), "Remote control": ("hazardous", 350),
    "Headphones": ("hazardous", 350), "Light bulb": ("hazardous", 400), "Calculator": ("hazardous", 200),
    "Camera": ("hazardous", 250), "Flashlight": ("hazardous", 200), "Corded phone": ("hazardous", 150),
    "Tin can": ("metal", 1200),
    "Plastic bag": ("plastic", 900),
    "Wine glass": ("glass", 350),
    "Box": ("paper", 700), "Envelope": ("paper", 250), "Book": ("paper", 400),
    "Toilet paper": ("residual", 300), "Paper towel": ("residual", 300), "Diaper": ("residual", 200),
    "Mug": ("residual", 450), "Coffee cup": ("residual", 0),
    "Banana": ("organic", 400), "Apple": ("organic", 350), "Orange": ("organic", 350), "Bread": ("organic", 300),
    "Vegetable": ("organic", 250), "Carrot": ("organic", 200), "Potato": ("organic", 200), "Lemon": ("organic", 200),
    "Tomato": ("organic", 200), "Strawberry": ("organic", 150), "Egg": ("organic", 200), "Cucumber": ("organic", 150),
    "Mango": ("organic", 100), "Pear": ("organic", 150), "Watermelon": ("organic", 150),
    "Human hand": ("none", 1500), "Human face": ("none", 700), "Human arm": ("none", 500), "Person": ("none", 500),
}
CLASSES = "https://storage.googleapis.com/openimages/v7/oidv7-class-descriptions-boxable.csv"
BOXES = "https://storage.googleapis.com/openimages/v6/oidv6-train-annotations-bbox.csv"
IMAGE = "https://open-images-dataset.s3.amazonaws.com/train/{}.jpg"


def crop(job) -> bool:
    image_id, boxes = job
    todo = [(b, o) for b, o in boxes if not o.exists()]
    if not todo:
        return True
    try:
        r = requests.get(IMAGE.format(image_id), timeout=30)
        r.raise_for_status()
        img = Image.open(io.BytesIO(r.content)).convert("RGB")
    except Exception:
        return False
    w, h = img.size
    for (x0, x1, y0, y1), out in todo:
        side = max((x1 - x0) * w, (y1 - y0) * h) * 1.3
        cx, cy = (x0 + x1) / 2 * w, (y0 + y1) / 2 * h
        c = img.crop((int(max(0, cx - side / 2)), int(max(0, cy - side / 2)),
                      int(min(w, cx + side / 2)), int(min(h, cy + side / 2))))
        c.thumbnail((400, 400))
        out.parent.mkdir(parents=True, exist_ok=True)
        c.save(out, quality=90)
    return True


def openimages() -> None:
    names = {r["LabelName"]: r["DisplayName"] for r in csv.DictReader(io.StringIO(requests.get(CLASSES, timeout=60).text))}
    missing = set(OPEN_IMAGES) - set(names.values())
    print("classes not in Open Images:", missing or "none", flush=True)
    want = {k: v for k, v in names.items() if v in OPEN_IMAGES}
    # Reservoir sampling: the 2 GB box list is streamed, never stored.
    rng = random.Random(0)
    keep, seen = defaultdict(list), Counter()
    with requests.get(BOXES, stream=True, timeout=120) as r:
        r.raise_for_status()
        lines = (line.decode() for line in r.iter_lines(chunk_size=1 << 20))
        head = next(lines).split(",")
        ix = {n: head.index(n) for n in ("ImageID", "LabelName", "XMin", "XMax", "YMin", "YMax",
                                         "IsOccluded", "IsTruncated", "IsGroupOf", "IsDepiction", "IsInside")}
        for line in lines:
            f = line.split(",")
            name = want.get(f[ix["LabelName"]])
            if not name:
                continue
            if "1" in (f[ix["IsGroupOf"]], f[ix["IsDepiction"]], f[ix["IsInside"]], f[ix["IsTruncated"]]):
                continue
            x0, x1, y0, y1 = (float(f[ix[k]]) for k in ("XMin", "XMax", "YMin", "YMax"))
            if (x1 - x0) * (y1 - y0) < 0.03 or min(x1 - x0, y1 - y0) < 0.1:
                continue
            seen[name] += 1
            cap, row = OPEN_IMAGES[name][1], (f[ix["ImageID"]], (x0, x1, y0, y1))
            if len(keep[name]) < cap:
                keep[name].append(row)
            elif cap and rng.random() < cap / seen[name]:
                keep[name][rng.randrange(cap)] = row
    print({n: f"{len(keep[n])}/{seen[n]}" for n in seen}, flush=True)
    jobs = defaultdict(list)
    for name, got in keep.items():
        for n, (image_id, box) in enumerate(got):
            jobs[image_id].append((box, ROOT / "openimages" / OPEN_IMAGES[name][0] / name.replace(" ", "_") / f"{image_id}_{n}.jpg"))
    with ThreadPoolExecutor(24) as pool:
        # "openimages back" starts from the other end: two processes finish the list sooner.
        todo = list(jobs.items())[:: -1 if "back" in sys.argv else 1]
        ok = sum(pool.map(crop, todo))
    print(f"{ok}/{len(jobs)} photos saved", flush=True)


def core50() -> None:
    """Hand-held cans, light bulbs, phones... The set is 5.9 GB of video frames, so read
    only the row groups that hold objects 16 to 25 (bulbs, cans) and keep every 12th frame."""
    import pyarrow.parquet as pq
    from huggingface_hub import HfFileSystem

    fs = HfFileSystem()
    out = ROOT / "core50"
    out.mkdir(parents=True, exist_ok=True)

    def one(path: str) -> int:
        saved = 0
        with fs.open(path, block_size=8 << 20) as f:
            q = pq.ParquetFile(f)
            for g in range(q.metadata.num_row_groups):
                st = q.metadata.row_group(g).column(2).statistics
                if st.max < 15 or st.min > 24 or st.max - st.min > 20:
                    continue
                t = q.read_row_group(g).to_pydict()
                for img, lab in zip(t["image"][::12], t["label"][::12]):
                    (out / img["path"]).write_bytes(img["bytes"])
                    saved += 1
        return saved

    with ThreadPoolExecutor(3) as pool:
        for n in pool.map(one, sorted(fs.glob("datasets/nhuy165/core50-sessions/data/*.parquet"))):
            print(n, flush=True)


# Open Food Facts / Open Beauty Facts: people's own photos of packaged products, often
# in a hand, with the material of each part of the packaging. Official bulk export.
MATERIALS = [
    ("paper", ("tetra", "cardboard", "paperboard", "paper", "carton")), ("glass", ("glass",)),
    ("metal", ("metal", "alumini", "steel", "tinplate")),
    ("plastic", ("plastic", "pet-", "pp-", "hdpe", "ldpe", "ps-", "polypropylene", "polyethylene", "polystyrene")),
]
MAIN_SHAPES = {"bottle", "jar", "can", "drink-can", "food-can", "canned", "tin", "box", "brick", "carton", "bag", "packet",
               "sachet", "wrapper", "pot", "tub", "tray", "tube", "bottle-or-flask", "aerosol", "container", "cup", "film"}
# Parts nobody would call the item itself.
SMALL_PARTS = ("lid", "cap", "seal", "label", "sleeve", "ring", "spoon", "straw", "pump", "stopper", "cork", "top", "tab")


def packaging_truck(parts) -> tuple[str, str] | None:
    """The truck and main shape, only when every visible part is of the same material."""
    trucks, shape = set(), None
    for q in parts or []:
        sh = (q["shape"] or "").split(":")[-1]
        if any(x in sh for x in SMALL_PARTS):
            continue
        m = (q["material"] or "").split(":")[-1]
        t = next((t for t, words in MATERIALS if any(w in m + "-" for w in words)), None)
        if t is None:
            return None
        trucks.add(t)
        if sh in MAIN_SHAPES:
            shape = shape or sh
    return (trucks.pop(), shape) if len(trucks) == 1 and shape else None


def openfacts(cap: int = 2500) -> None:
    import pyarrow.compute as pc
    import pyarrow.parquet as pq

    db = ROOT / "offdb"
    snapshot_download("openfoodfacts/product-database", repo_type="dataset", local_dir=db, allow_patterns=["food.parquet", "beauty.parquet"])
    cols = ["code", "packagings.list.element.shape", "packagings.list.element.material", "images.list.element.key", "images.list.element.imgid"]
    found = defaultdict(list)
    for name, base in (("beauty", "https://images.openbeautyfacts.org/images/products/"),
                       ("food", "https://openfoodfacts-images.s3.eu-west-3.amazonaws.com/data/")):
        q = pq.ParquetFile(db / f"{name}.parquet")
        for b in q.iter_batches(50_000, columns=cols):
            b = b.filter(pc.greater(pc.fill_null(pc.list_value_length(b["packagings"]), 0), 0))
            for r in b.to_pylist():
                got = packaging_truck(r["packagings"])
                if not got:
                    continue
                # The uncropped photo behind the product's front picture.
                ids = {i["imgid"] for i in r["images"] or [] if (i["key"] or "").startswith("front") and i["imgid"]}
                code = (r["code"] or "").zfill(13)
                if ids and code.isdigit():
                    path = f"{code[:3]}/{code[3:6]}/{code[6:9]}/{code[9:]}/{min(ids)}.400.jpg"
                    found[got].append((base + path, ROOT / "openfacts" / got[0] / f"{got[1]}_{code}.jpg"))
    print({"/".join(k): len(v) for k, v in found.items()}, flush=True)
    rng = random.Random(0)
    todo = [job for jobs in found.values() for job in rng.sample(jobs, min(cap, len(jobs)))]
    rng.shuffle(todo)

    def save(job) -> bool:
        url, out = job
        if out.exists():
            return True
        try:
            r = requests.get(url, timeout=30, headers={"User-Agent": "TrasherDatasetBuilder/1.0"})
            r.raise_for_status()
            Image.open(io.BytesIO(r.content)).verify()
        except Exception:
            return False
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(r.content)
        return True

    with ThreadPoolExecutor(24) as pool:
        print(f"{sum(pool.map(save, todo))}/{len(todo)} photos saved", flush=True)


def main() -> None:
    source = sys.argv[1]
    dest = ROOT / source
    if source == "openimages":
        openimages()
    elif source == "openfacts":
        openfacts()
    elif source == "core50":
        core50()
    elif source == "realwaste":
        # Thousands of small files: git fetches them in bulk.
        subprocess.run(["git", "clone", "--depth", "1", "https://huggingface.co/datasets/shahzaibvohra/realwaste", str(dest)], check=True)
    else:
        snapshot_download(HUB[source], repo_type="dataset", local_dir=dest)
    print(source, "done", flush=True)


if __name__ == "__main__":
    main()
