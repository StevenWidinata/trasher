# Trasher

Hold a piece of garbage up to the camera and Trasher sorts it into one of seven trucks: organic, plastic, paper, glass, metal, e-waste & hazardous, or residual. The item flies into its truck, the truck drives off, and it comes back in a new paint job.

Everything runs in the browser. Camera frames never leave the device.

## Run it

```bash
npm install
npm run dev
```

Open the printed localhost URL and allow the camera. Camera access needs `localhost` or an `https` page.

## How a scan works

1. The station reads the empty scan square for about a second (calibration).
2. When something enters the square and holds still for 0.7 s, it locks.
3. The classifier looks at the item. If it is at least 60% sure, the item goes straight to its truck. If not, you pick the truck, either from the list or by tapping a truck.
4. Take the item away to scan the next one.
5. If it went into the wrong truck, press **Wrong truck?** and tap the right one. The item flies over, and the station learns from it.

## Status

| Phase | What | State |
| --- | --- | --- |
| 1 | App shell, camera, scan logic, trucks and animations | done |
| 2 | Train the classifier on public garbage datasets | done (97.3% on held-out photos, see `training/`) |
| 3 | Live in-browser detection (ONNX Runtime Web, WebGPU) | done |
| 4 | History and learning from your corrections (IndexedDB) | done |
| 5 | Offline support, tests, performance, deploy | next |

## The model

A ConvNeXt V2 nano network trained on about 15,000 garbage photos (see [training/](training/README.md)). It is a 30 MB file in `public/models/`, downloaded once and cached by the browser.

It runs in a Web Worker, so the download and each scan never stall the camera or the animations:

- With WebGPU (current Chrome and Edge, most GPUs), it runs on the graphics card and also looks at a mirrored copy of the item, which is slightly more accurate.
- Without it, it runs on the CPU with WebAssembly, on up to four threads.

The HUD on the camera shows which one is in use and how long the last scan took (about 100 to 200 ms on a laptop). If the model cannot load, the station says so and asks you for each item.

Several CPU threads need a cross-origin isolated page. The dev and preview servers send the two headers that turn it on, and the production host has to send them too:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

## History and learning

Every sort is saved in the browser (IndexedDB): a small photo, the truck, how it got there (automatic, by hand, or moved), the station's guess and how sure it was. **History** in the top bar opens the list, with totals per truck, filters, a CSV export (no photos) and a button to clear it. Up to 2,000 scans are kept; the oldest go first. Nothing leaves the device.

Items you sort by hand or move to another truck teach the station. It keeps the model's image features for each one, and when a new item looks almost the same as one of them, it leans towards the truck you chose. The HUD and the history say when that decided a sort ("using what you taught it"). **Forget what it learned** in the history resets it without touching the list.

Only near copies count. The model's features group tightly by truck, so a looser match would pull every bottle towards one correction. The thresholds were measured on held-out photos with `training/calibrate_knn.py`: about 60 corrections fixed 15 wrong answers and broke none, and corrected items were right on their next shot 57% of the time instead of 44%.

## Scripts

- `npm run dev`: start the dev server
- `npm run build`: type-check and build
- `npm test`: unit tests (state machine, item detector, history, learning)
- `npm run lint`: oxlint
