# Vault Sightline Shadow

A browser tool that shows what fixed CCTV cameras saw in one room, and where they were blind. It draws a 3D room from a phone scan, puts two virtual ceiling cameras in it, and marks every surface and every person that no camera saw. Nothing that no camera saw is ever drawn as if it was seen: an unseen surface is shadow, an unseen person is a red pin, never a body.

Made for the Kiro hackathon (Kiroween). Demo modes: **1** right-click peel, **2** live blind-spot guard, **5** camera-coverage planner. Modes 3 and 4 are parked.

## Run it (offline, no sign-in, no paid service)

Needs Node.js 20 or newer and Python only for the optional screenshot scripts.

```powershell
cd app
npm install                                      # once; needs the network this one time
npm run build                                    # copies the scan, room shell and scenario into app/public, then builds app/dist
npx vite preview --host 127.0.0.1 --port 4173    # open http://127.0.0.1:4173/
```

After `npm install` nothing is fetched from the internet: Three.js, the point cloud (`room-scan/points.bin`), the mannequin (`app/public/models/Xbot.glb`) and every font are local. Do not run the dev server (`npm run dev`) and other heavy tools at the same time on a small laptop.

Engine tests (from the repo root): `npm run test:golden`. Engine smoke run on the real data: `npx tsx scripts/smoke.ts` (writes `reports/engine-smoke.md`).

URL flags: `?render=points` (default, scan points drawn), `?render=boxes` (no points, boxes and shadows only), `?quality=low` (no postprocessing), `?assume=seen` (DEMO only, ignores the engine, the UI says so).

Keys: `1` CCTV, `2` Person POV (click, mouse look, W A S D, Shift), `3` Orbit (drag, wheel). Right-click in CCTV peels, `Esc` returns. Reduced-motion setting in the OS turns every glide into a cut.

## What is in the repo

| Folder | What |
|---|---|
| `app/` | Vite + React + TypeScript + Three.js front end (views, peel, shadows, timeline, planner) |
| `engine/` | Pure TypeScript engine: camera model, visibility rays on box proxies, observed rule, gap detector, coverage grid, scale guard |
| `contracts/` | One behaviour contract per engine module. The contract wins over the code |
| `tests/golden/` | Frozen golden tests, one file per contract |
| `data/scene/`, `data/scenario/` | Room shell (boxes, cameras) and the scenario (two subjects, door motion) |
| `room-scan/` | The scan (427,000 coloured points) and its own small viewer. Looks only |
| `reports/` | Engine smoke run, wiring and fix reports, reviews |

## The three demo modes

1. **Right-click peel.** In a locked CCTV view, right-click. The view freezes, glides about 20 degrees off axis in 350 ms into 3D, and the surfaces no camera sees fade in as slate shadow with a crimson edge and a hatch. `Esc` or "Return to CCTV" glides back in 300 ms.
2. **Live blind-spot guard.** Press Play. Two event kinds appear on the timeline, in the event list and as alerts, each with the camera name and the time: hands not observed, and subject not observed. The grey mannequin is drawn only for the body parts the engine says a camera saw (head, torso, left hand, right hand each have their own flag).
5. **Camera planner.** Open "Planner". Drag a white camera ball in Orbit view, or use the yaw and pitch sliders. "+ Add virtual CAM 03" adds a third, made-up camera to test coverage; "Remove virtual CAM 03" takes it away. Coverage numbers, shadows and events are recomputed by the engine. A camera dragged outside the room shows the engine error code and keeps the last valid result.

## Two-minute demo script

Times are the scenario clock (the timeline under the view). Numbers are from the engine on the real files (`reports/engine-smoke.md`, `reports/app-fix-3.md`).

| Time | Do | Say |
|---|---|---|
| 0:00 | Open the page. It starts paused at 0 s. CAM 01 is shown, locked. | "This is a render of a room scan seen from a guessed ceiling mount. No camera footage exists or is invented." Point at the legend and the limits. |
| 0:20 | Right-click the view. | "Peel: the same camera, but now in 3D. The dark crimson-edged areas are surfaces no camera sees." Press `Esc` to return. |
| 0:40 | Press `3` for Orbit. Click the first event in the list, **Subject A: Hands not observed**. Press Play. | "Subject A walks to the wardrobe." |
| 0:55 | Stop at 9.5 s (or let it run). | "From **7.9 to 11.6 s** (3.7 s) the hands are not observed: hidden by the wardrobe body. Last seen by CAM 02 at 7.8 s. The mannequin loses its hands and the arms stay at rest. We do not draw a reach nobody saw. The small pin is the last observed hand position." |
| 1:15 | Click the second event, **Subject B: Subject not observed**. | "Subject B, **21.4 to 24.8 s** (3.4 s): outside every camera's view. The body is gone and only a red pin marks the last observed position. Last seen by CAM 01 at 21.3 s." |
| 1:35 | Open "Planner". Drag CAM 02 toward the middle of the room (about x 1.2, z 2.0), or move its yaw slider. | "Coverage is recomputed by the engine: hands-height coverage drops from 92.9 % to 78.6 % for that move, and the shadow and events change at once." |
| 1:50 | Drag a camera outside the walls. | "Outside the room the engine refuses and says why: `CAMERA_OUTSIDE_SHELL`. It is never shown as 0 %." |
| 2:00 | End. | "We show how sure we are." |

## Limits, in plain words

- **No footage.** The "camera views" are renders of one phone scan of the room. Nothing in them was recorded by a CCTV camera and nothing was invented to fill gaps.
- **Scale is a GUESS, plus or minus 20 %.** No object in the scan was measured. Every size and distance in metres can be off by that much.
- **No ceiling scan.** The ceiling (2.7 m) is assumed. The scan stops at about 1.4 m height.
- **Camera mounts are guessed.** Positions and aim of the two cameras were chosen, not measured.
- **Box proxies.** Visibility is computed on simple boxes for the furniture, the wardrobe door and the walls, not on the scan points. Real shapes will differ.
- **Poses are illustrative.** The mannequin follows tracked points (position, heading, head angles, hand points). The walking style, arm swing and foot placement are animation, not measurements.
- **The 3D view is an aid, not evidence.** Each event keeps its camera name and time so a person can open the original frame. Do not use the 3D view as proof.
- **Subjects are neutral.** "Subject A" and "Subject B" are grey shapes. No face, gait, skin or hair colour is drawn.
- **Scenario times are a claim.** The two subjects and their paths are staged data in `data/scenario/`. The event times come from the engine, not from the scenario notes.
- **Not checked:** other browsers, a real GPU frame rate, touch input. Screenshots were made with software rendering.

## Licences and credits

- This project: MIT, see LICENSE. The Xbot model and the scan keep their own licence notes below.
- Three.js, React, Vite: MIT.
- The mannequin `app/public/models/Xbot.glb` is the Xbot model from the three.js examples. Its bones are named `mixamorig:`, so it looks Mixamo-derived. **Its licence is unverified here.** Check it before any public release, or swap the model.
- Depth Anything V2 small was used offline to build the scan. Check its licence before redistributing the scan. Sentry4D-CV is inspiration only; none of its code is used.
