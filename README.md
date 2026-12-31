# Trasher

Hold a piece of garbage up to the camera and Trasher sorts it into one of seven trucks: organic, plastic, paper, glass, metal, e-waste & hazardous, or residual. The item flies into its truck, the truck drives off, and it comes back in a new paint job.

Everything runs in the browser. Camera frames never leave the device.

**Try it:** https://trasher-seven.vercel.app

## Run it

```bash
npm install
npm run dev
```

Open the printed localhost URL, press **Start the camera** and allow it. Camera access needs `localhost` or an `https` page.

## How a scan works

1. The station reads the empty scan square for about a second (calibration).
2. When something enters the square, the station zooms in on what changed and looks at it several times a second, averaging the looks. Two sure looks that agree send the item to its truck.
3. If the looks do not settle it, the station decides after the item was held still for 0.7 s in total (a wobble only pauses the count), or after 1.8 s at most. If it is at least 60% sure, the item goes to its truck. If not, it offers its best guesses to tap; you can also pick from the list or tap a truck.
4. Take the item away to scan the next one.
5. If it went into the wrong truck, press **Wrong truck?** and tap the right one. The item flies over, and the station learns from it.

While you hold an item, the square shows what the station thinks it is so far. On a computer, **1** to **7** pick a truck, **W** fixes the last sort and **Esc** cancels. Turn the keys off with **Shortcuts** above the list.

The first visit starts with a short guide; the question mark in the top bar brings it back. The station warns you when the picture is too dark. On phones there are buttons for the front and back camera and, where the browser allows it, the camera's light.

The station plays a short sound (and vibrates, on phones that can) when an item lands and when it needs you to pick; the speaker button in the top bar turns both off. After each sort it shows a tip on how to throw the item away. Rules differ from place to place, so check yours.

## Whiff

Whiff is the station's skunk. It stands beside the scan square (in the bar under the screen on phones) and its pose follows the scan: it watches the empty square, sniffs at an item, shrugs when the station is unsure, and points at the trucks when an item is on its way. The stripe on its tail takes the colour of the truck the item went to. Click it and it does what skunks do.

It is one inline SVG in `src/components/Skunk.tsx`. The poses are CSS (`.skunk[data-mood]` in `src/index.css`), and `skunkMood.ts` picks one from the scan's phase. With reduced motion it still changes pose, without moving in between.

## Status

| Phase | What | State |
| --- | --- | --- |
| 1 | App shell, camera, scan logic, trucks and animations | done |
| 2 | Train the classifier on public garbage datasets | done; retrained on real-world photos (see `training/`) |
| 3 | Live in-browser detection (ONNX Runtime Web, WebGPU) | done |
| 4 | History and learning from your corrections (IndexedDB) | done |
| 5 | Offline support, tests, performance, deploy | done |

## The model

A ConvNeXt tiny network, pretrained by Meta (DINOv3) and trained further on about 70,000 photos, most of them taken in real places (see [training/](training/README.md)). It is a 56 MB file in `public/models/`, downloaded once and cached by the browser. It is a derivative of DINOv3 and is shared under the [DINOv3 License](public/models/DINOV3-LICENSE.md).

On real-world photos kept out of training it is right 86% of the time, averaged over trucks and sources; the first model managed 54%. On clean studio photos both score about 97%.

It runs in a Web Worker, so the download and each scan never stall the camera or the animations:

- With WebGPU (current Chrome and Edge, most GPUs), it runs on the graphics card.
- Without it, it runs on the CPU with WebAssembly, on up to four threads.

The HUD on the camera shows which one is in use and how long the last scan took (on a laptop about 100 ms with WebGPU, 300 ms on the CPU). If the model cannot load, the station says so and asks you for each item.

Several CPU threads need a cross-origin isolated page, which takes two headers (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`). `vercel.json` sends them in production, along with a content security policy. `npm run preview` reads the same file, so a local build runs under the live site's rules. Any other host has to send them too.

## Offline

After the first visit, Trasher works without a connection, model included. A service worker (`sw/service-worker.js`, filled in by the build) saves two sets of files:

- The app itself, replaced on every deploy.
- The model and the runtime this device uses, about 70 to 85 MB. These stay across deploys and are only downloaded again when they change.

The dev server does not use it. To try it, run `npm run build` and `npm run preview`.

## History and learning

Every sort is saved in the browser (IndexedDB): a small photo, the truck, how it got there (automatic, by hand, or moved), the station's guess and how sure it was. **History** in the top bar opens the list, with totals per truck, filters, a CSV export (no photos) and a button to clear it. The bin next to a scan deletes it, along with what it taught the station, and **Undo** brings both back. Up to 2,000 scans are kept; the oldest go first. Nothing leaves the device.

Items you sort by hand or move to another truck teach the station. It keeps the model's image features for each one, and when a new item looks almost the same as one of them, it leans towards the truck you chose. The HUD and the history say when that decided a sort ("using what you taught it"). **Forget what it learned** in the history resets it without touching the list.

Only near copies count. The model's features group tightly by truck, so a looser match would pull every bottle towards one correction. The thresholds were measured on held-out photos with `training/calibrate_knn.py`: 143 corrections fixed 73 wrong answers out of 1,800 new shots and broke 10, and corrected items were right on their next shot 70% of the time instead of 44%. Corrections belong to the model they were taught to: after a model update, the station starts learning afresh. The new shots are altered copies of the same photos, so expect less from a real second look.

## Scripts

- `npm run dev`: start the dev server
- `npm run build`: type-check and build
- `npm test`: unit tests (state machine, item detector and zoom, history, learning)
- `npm run test:e2e`: browser tests against a production build (full scan flow, offline reload, accessibility). Run `npx playwright install chromium` once first. They use a fake camera and a photo from the MIT-licensed [Garbage Dataset](https://huggingface.co/datasets/Dhurgananth/waste-garbage-management-dataset)
- `npm run lint`: oxlint

## Deploy

Every push to `main` is built and published by Vercel, using the settings in `vercel.json`. Deploy by pushing, not with `vercel deploy` from a training machine: that also tries to upload the local training data.
