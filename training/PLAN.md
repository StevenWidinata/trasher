# Model v2: plan

Goal: sort real items, held up to a real webcam, correctly and without a wait.

## What is wrong today

1. **The 97.3% was measured on the wrong photos.** Test and training photos come from the same collection: one item, plain background. Nothing in it is hand-held, crumpled, dim or in a messy room. The score says little about a webcam.
2. **The training data has the same gap.** About 15,000 studio-like photos, 894 of metal, and no hands or faces. A hand or a face in the square still gets forced into a truck.
3. **Most of the wait may not be the model.** A scan is a lock timer (0.7 s of holding still, restarted by every wobble), then the model. A hand is never quite still, so the timer can restart many times.
4. **The model step is slower than it needs to be.** Chrome picks the integrated GPU on this laptop. There the model takes 110 ms per look, and it looks twice (normal and mirrored): 197 ms. Loading and warming up take about 6 s.

## Phase A: an honest exam

- Bower (consumer phone photos of waste, labelled by material and object) is never trained on. Half of its photos pick between models, the other half are scored once, at the end.
- Held-out parts of TACO (street litter), RealWaste (landfill) and Open Images, split by photo, and of CORe50 (objects in a hand, filmed), split by object.
- The old test photos stay, so a gain on real photos cannot hide a loss there.
- The current model takes this exam first. That is the number to beat.

## Phase B: better data

| Source | Brings |
| --- | --- |
| TACO | litter in streets, grass, sand |
| RealWaste | dirty, crushed, wet items |
| Household waste (30 classes) | everyday items, many in real scenes |
| Bangladesh recyclables | plastic bags and wrappers |
| CORe50 | items in a hand, indoors and outdoors |
| Open Images train | cans, bags, electronics, food, tissue, mugs, and hands and faces |

One rule book maps every label to a truck and matches the app's own examples (tissues and ceramics are residual). Labels whose material is uncertain are left out. Near-duplicates are removed across all sources before splitting.

Hands, faces and people get no truck: the model is trained to be unsure about them, so the station asks instead of guessing.

## Phase C: training

- Backbone candidates, by browser speed and strength: ConvNeXt-Tiny and ConvNeXt-Nano. Both skip the GRN layers that slow the current model.
- Webcam-like augmentation: cluttered crops, small items, blur, noise, JPEG, colour cast, low light, things covering the item.
- Balanced sampling over trucks and sources, so one big source does not decide everything. Averaged weights (EMA).
- If a larger model does clearly better on the exam, it teaches the small one.

## Phase D: speed in the app

- Look while the item is being held, not after the timer, and average the looks. Commit as soon as they agree.
- Wobble pauses the timer instead of restarting it.
- One look per frame instead of two.

## Phase E: ship

- Calibrate the confidence, so "60% sure" means it, and re-measure the learning thresholds (`calibrate_knn.py`).
- Export to ONNX, check it against PyTorch and in Chrome on the GPU and the CPU, run all unit and browser tests, deploy.

It ships only if it beats the current model on the exam. The results go in `README.md`.

## Progress (25 Dec 2026)

- Phases A, B and D done. All 19,685 usable product photos are in `data/split2.csv` (about 74,000 training photos).
- Phase C: the full run `runs/v2_main` is set up but has not finished a pass: other programs (Docker, Unity) held the memory. `train_patient.sh` waits for 5 GB free memory, saves every 400 batches, steps aside when memory runs short and goes on by itself. Log: `data/logs/v2_main.log`.
- `v2_facts` (short run: 83% real, 82% on Bower, 94% studio) is in the app, with its own learning thresholds, the DINOv3 licence and all tests passing. `v2_main` replaces it only if it does better.

Next, from `training/`:

```bash
bash train_patient.sh --model convnext_tiny.dinov3_lvd1689m --name v2_main --epochs 12 --batch 16 --accum 4   # about an hour of running; the same command resumes
.venv/Scripts/python exam.py --split test --runs convnextv2_nano v2_main    # once
.venv/Scripts/python export.py --run v2_main
.venv/Scripts/python calibrate_knn.py --run v2_main                         # then update src/learn/knn.ts
```

Then copy the model to `public/models/`, add the DINOv3 licence next to it, run the unit and browser tests, update the READMEs and push (a push goes live).

Lessons saved with the old model have 640 numbers, the new one makes 768: `knn.ts` skips those that do not match.
