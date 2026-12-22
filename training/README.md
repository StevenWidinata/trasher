# Training the Trasher classifier

This folder trains the model that sorts photos into the seven trucks, scores it, and exports it to ONNX for the browser.

## Setup

Python 3.13 and an NVIDIA GPU (any recent card with 4 GB or more).

On a 4 GB laptop card (the default batch of 32 fits), close other GPU apps (Blender, Unity, games). If training memory spills into shared system memory, Windows keeps it running about ten times slower instead of failing. An epoch takes about two minutes on an RTX 3050 Laptop GPU.

```bash
python -m venv .venv
.venv/Scripts/python -m pip install torch==2.11.0 torchvision==0.26.0 --index-url https://download.pytorch.org/whl/cu128
.venv/Scripts/python -m pip install -r requirements.txt
```

## Steps

```bash
.venv/Scripts/python fetch_data.py      # download the datasets into data/raw
.venv/Scripts/python prepare.py         # map labels, drop duplicates, split
.venv/Scripts/python train.py --model convnextv2_nano.fcmae_ft_in22k_in1k
.venv/Scripts/python evaluate.py --run convnextv2_nano
.venv/Scripts/python export.py --run convnextv2_nano
```

`data/`, `runs/` and the virtual environment are ignored by git. The reports in `report/` and the metadata in `export/*/meta.json` are committed. The app uses `trasher.fp16.onnx` and `meta.json`, copied to `public/models/`. Copy them again after retraining.

If a step fails partway, `fetch_data.py` skips a dataset that already has photos. Check the counts per folder: an interrupted clone of the Garbage Dataset leaves classes empty. Fix it with `git reset --hard && git lfs pull` inside `data/raw/garbage`.

## Data

| Source | Photos | Licence | Used for |
| --- | ---: | --- | --- |
| [Garbage Dataset](https://huggingface.co/datasets/Dhurgananth/waste-garbage-management-dataset) | 19,762 | MIT | all trucks |
| [TrashNet](https://huggingface.co/datasets/garythung/trashnet) | 2,527 | MIT | plastic, paper, glass, metal, residual |
| [Open Images V7](https://storage.googleapis.com/openimages/web/index.html) validation + test, cropped | ~1,500 | images CC BY 2.0, boxes CC BY 4.0 | e-waste: phones, laptops, keyboards, mice, remotes, headphones, bulbs, calculators, cameras |

How source labels map to trucks:

| Truck | Source labels |
| --- | --- |
| Organic | biological |
| Plastic | plastic |
| Paper | paper, cardboard |
| Glass | glass |
| Metal | metal |
| E-waste & hazardous | battery, Open Images electronics |
| Residual | trash, clothes (capped at 1,400), shoes (capped at 900) |

Duplicate photos across sources are removed with a perceptual hash before splitting, so no test photo also appears in training. The Garbage Dataset already contains TrashNet, so all but one TrashNet photo drop out as duplicates: TrashNet adds almost nothing and could be removed from `fetch_data.py`.

After deduplication: 15,323 photos, split 80/10/10 per truck and source.

## Results

`convnextv2_nano` (15M parameters, 224 px), 14 epochs, about 30 minutes on an RTX 3050 Laptop GPU:

- 97.3% accuracy on 1,532 held-out test photos. The weakest trucks are metal (95.5% F1) and plastic (95.8% F1).
- At the app's 0.6 confidence floor it sorts 98.6% of test photos on its own and is right 98.4% of those times.
- The fp16 ONNX file is 30 MB and gives the same top class as PyTorch on every checked photo.
- The fp16 file keeps the GRN layers' reductions in fp32. In pure fp16 those sums can pass fp16's limit of 65,504, and on WebGPU the model then returns NaN for some photos.

Full numbers and the confusion matrix: [report/convnextv2_nano/report.md](report/convnextv2_nano/report.md). These are scores on photos like the training ones. Expect lower accuracy on a live webcam, which Phase 3 will measure.

## Known gaps

- Hazardous waste other than batteries (paint, chemicals, medicine) has no training photos yet.
- Most source photos show one item on a plain background. Real webcam scenes are messier: augmentation (crops, lighting, blur, occlusion) narrows the gap, and corrections you make in the app (phase 4) close it further on your own device.
