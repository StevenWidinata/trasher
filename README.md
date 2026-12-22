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
3. The classifier looks at the item. If it is sure enough, the item goes straight to its truck. If not, you pick the truck, either from the list or by tapping a truck.
4. Take the item away to scan the next one.

## Status

| Phase | What | State |
| --- | --- | --- |
| 1 | App shell, camera, scan logic, trucks and animations | done |
| 2 | Train the classifier on public garbage datasets | done (97.3% on held-out photos, see `training/`) |
| 3 | Live in-browser detection (ONNX Runtime Web, WebGPU) | next |
| 4 | History and learning from your corrections (IndexedDB) | planned |
| 5 | Offline support, tests, performance, deploy | planned |

Until Phase 3 ships, there is no model, so the station asks you to pick the truck for every item.

## Scripts

- `npm run dev`: start the dev server
- `npm run build`: type-check and build
- `npm test`: unit tests (state machine, item detector)
- `npm run lint`: oxlint
