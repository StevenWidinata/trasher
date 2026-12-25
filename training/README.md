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

## Version 2: real-world photos

The model in the app is `v2_main`. The first model scored 97% on studio photos and 56% on real ones, so version 2 is trained and judged on photos from streets, homes, landfills and hands. The why and the data sources are in [PLAN.md](PLAN.md).

```bash
.venv/Scripts/python fetch_real.py                      # download into data/raw2
.venv/Scripts/python prepare_real.py <source> ...       # crop, once per source
.venv/Scripts/python prepare_real.py                    # merge, drop near-duplicates, split
bash train_patient.sh --model convnext_tiny.dinov3_lvd1689m --name v2_main --epochs 12 --batch 16 --accum 4
.venv/Scripts/python exam.py --split test --runs convnextv2_nano v2_facts v2_main
```

Scores on the test half of the exam, photos that neither trained a model nor picked one (mean recall over trucks; `report/v2_main/exam_test.json`):

| Photos | First model | `v2_facts` (short run) | `v2_main` |
| --- | ---: | ---: | ---: |
| **Real photos overall** | 54% | 83% | **86%** |
| Phone photos of waste (Bower, never trained on) | 60% | 80% | 83% |
| Real homes (Kaggle) | 47% | 87% | 92% |
| Landfill (RealWaste) | 54% | 90% | 93% |
| Open Images | 69% | 96% | 96% |
| Street litter (TACO) | 26% | 69% | 72% |
| Clean studio photos | 97% | 95% | 97% |
| Hands and faces left alone | 7% | 94% | 96% |

Plastic is still the weakest truck on real photos (81% recall, 73% with `v2_facts`). `v2_main` sorts more street litter without asking (79% instead of 62%), and is right a little less often when it does (84% instead of 87%).

## Steps for the first model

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

## Learning from corrections

For `v2_main` the vote starts at 0.96 and counts fully from 0.985 (`report/v2_main/knn.json`): 73 fixed, 10 broken over 1,800 new shots. The numbers below are from the first model.

The app keeps the embedding of every item you sort by hand or move, and blends a vote of the nearest ones into the model's scores (`src/learn/knn.ts`). `calibrate_knn.py` picks its thresholds on the test photos. Two augmented views of the same photo stand in for two webcam shots of one item:

```bash
.venv/Scripts/python calibrate_knn.py     # writes report/knn.json
```

| Pair of photos | Median similarity | 5th percentile |
| --- | ---: | ---: |
| Two shots of the same item | 0.995 | 0.89 |
| Two items, same truck | 0.83 | 0.28 |
| Two items, different trucks | -0.06 | -0.18 |

Same-truck pairs reach 0.98 at the 95th percentile, so the vote only starts at 0.98 and counts fully from 0.99. With the first shot of the 62 photos the model got wrong or was unsure about as corrections, the next shots: 15 fixed, 0 broken, accuracy 96.9% → 97.4%. A threshold of 0.75 broke 44% of the right answers.

## Known gaps

- Hazardous waste other than batteries (paint, chemicals, medicine) has no training photos yet.
- Most source photos show one item on a plain background. Real webcam scenes are messier: augmentation (crops, lighting, blur, occlusion) narrows the gap, and corrections you make in the app (phase 4) close it further on your own device.

## Small items

The training photos are mostly filled by their item. Held far from the camera, an item is small in the scan square, and the model does much worse. So the app zooms in on the pixels that differ from the empty desk before it asks the model (`itemZoom` in `src/scan/presence.ts`). `small_items.py` measures this by pasting the 1,532 test photos onto plain desks at random places:

| Item fills | Whole square | Zoomed in |
| --- | ---: | ---: |
| 35 to 55% of the width | 55 to 64% | 92 to 95% |
| 55 to 80% | 85 to 89% | 93 to 95% |
| 85 to 100% | 96 to 97% | 96 to 97% |

Ranges are across a grey, a white and a wood-coloured desk. The photos keep their own backgrounds, which makes the zoom look a little better here than it will on a real desk, and nothing here has a hand in the picture.
