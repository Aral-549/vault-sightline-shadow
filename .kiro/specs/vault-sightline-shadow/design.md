# Design: Vault Sightline Shadow (demo cut)

Requirements: `requirements.md`. Numbers: `contracts/`.

## Overview
A static web app (Vite + React + TypeScript + Three.js). A pure TypeScript engine computes visibility, gaps and coverage from boxes. The app only draws and handles input.

```
data/scene/room-shell.json ─┐
data/scenario/*.json ───────┼─> engine (pure TS) ──> events, coverage numbers
                            │        ^
                            │   scale guard (refuses on mismatch)
                            └─> app (Three.js views, peel, planner UI)
```

## Components

| Part | Folder | Job | Contract |
|---|---|---|---|
| Scene data | `data/scene/` | Box shell, furniture proxies, wardrobe door, two cameras, walkable floor. Made by another worker. | CON-CAM |
| Scenario data | `data/scenario/` | Subject frames (`floorPos`, `headingDeg`, `handsWorld`), occluder keyframes, `scaleRef`. Made by another worker, ground truth by an independent script. | CON-SCALE |
| Camera maths | `engine/camera.ts` | forward/right/up, project to pixel, in-frame test | CON-CAM |
| Visibility | `engine/visibility.ts` | segment vs box and oriented box, `seenBy`, occluder pose at t | CON-VIS |
| Observed rule | `engine/observed.ts` | `groupSeen`, `observed` | CON-OBS |
| Gap detector | `engine/gaps.ts` | runs of unseen hands (`BLIND_SPOT_GAP`) and unobserved person (`SUBJECT_UNOBSERVED`) to events | CON-GAP |
| Run and loaders | `engine/run.ts` | `loadScene`, `loadScenario`, `runScenario`: scale check first, spans, samples, events | CON-RUN |
| Coverage | `engine/coverage.ts` | 0.25 m grid, two heights | CON-COV |
| Scale guard | `engine/scale.ts` | `checkScale`, called first by `runScenario` | CON-SCALE |
| Peel | `engine/peel.ts` | pure state machine and pose function (no Three.js); plain-data state, coded event and config errors | CON-PEEL |
| Smoke script | `scripts/smoke.ts` | runs the engine on the real data and writes `reports/engine-smoke.md`; reads files, so it is not in `engine/` | none |
| Views | `app/views/` | scene render, projected camera views, mannequin and pin, shadow look | R7, R8 |
| Planner UI | `app/planner/` | drag cameras, door slider, numbers panel | R5 |
| Timeline UI | `app/timeline/` | scrubber, gap marks, event list | R4.7 |

## Key decisions

1. **Rays on boxes, not on the point cloud.** A cloud cannot be raycast safely. The point cloud is only for the look. This also gives one engine for mode 2 and mode 5, on the CPU. A 0.25 m grid on this room is under 300 points per height, so no GPU depth maps are needed.
2. **One `groupSeen` rule.** The mannequin and the gap use the same function. `BLIND_SPOT_GAP` fires on the hands group alone; the mannequin uses 2 of 3; `SUBJECT_UNOBSERVED` fires when the 2-of-3 rule fails for 400 ms. A person with head and torso seen but hands hidden is drawn without hands and a gap runs. A person outside every camera's view gets a pin and an unobserved event, worded "outside every camera's view".
   Pins sit at the last observed position, or are null ("position unknown"). Unseen ground truth is never used.
   Each frame says which parts were seen (`head.seen`, `torso.seen`, `handsSeen [left, right]`). A gap pin is built only from the hands seen at the last seen sample, never from an unseen hand (fix 3 F3). Frames outside the shell are listed in `outsideRoom` per subject; they are not gaps and not dropped silently.
3. **Integer milliseconds at the edge, exact period inside.** Scenario seconds are rounded once at the edge. The frame period is the unrounded `1000/hz` ms (`dtMs` may be fractional, for example 33.33 at 30 Hz). A step is valid when it is within 1 ms of that period, and a run lasts `n x dtMs`. This keeps 30, 24, 15 and 60 Hz data (fix 3 F1).
4. **Scale guard at the single entry point.** `runScenario(scene, scenario)` checks first. No other path produces events or coverage.
5. **Head and torso are derived** from `floorPos` (1.60 m, 1.20 m) because tracks give floor position and hands only. Limit: upright body only.
6. **The peel is a pure function of time and events.** The app calls it each frame and moves the Three.js camera to the pose it returns. Reduced motion is an input.
7. **No invented footage.** The "camera views" are renders of the scan. The UI says so.

## Data shapes
Shapes follow spec.md section 5 (`subject-tracks.json` frames, `occluders` keyframes) plus a top-level `scaleRef` in the scenario, and the shapes in `data/scene/room-shell.json` (`shell`, `furniture`, `occluders` with `pivot`, `localMin`, `localMax`, `cameras` with `fovDeg` and `resolution`, `walkableFloor`).

## Error handling
Every engine error has a code from the contract. The app shows the code and the cause. It never turns an error into "not visible" or "0 %".
One order for all functions (`contracts/README.md`): scale, then shape, then placement, then result.

| Group | Codes |
|---|---|
| Scale | `SCALE_MISSING`, `SCALE_INVALID`, `SCALE_MISMATCH` |
| Shape | `SHELL_INVALID`, `CAMERA_INVALID`, `ROLL_UNSUPPORTED`, `CAMERA_DUPLICATE_ID`, `PROXY_INVALID`, `OCCLUDER_INVALID`, `POINT_INVALID`, `SUBJECT_INVALID`, `SAMPLES_INVALID`, `FLOOR_NOT_RECT`, `HOLE_INVALID`, `SUMMARY_INVALID`, `PEEL_CONFIG_INVALID`, `PEEL_EVENT_INVALID` |
| Placement | `CAMERA_OUTSIDE_SHELL`, `CAMERA_INSIDE_OCCLUDER`, `FLOOR_RECT_OUTSIDE_SHELL`, `HEIGHT_OUTSIDE_SHELL` |
| Result | `GRID_EMPTY`, `PIVOT_OFF_AXIS` |

New in fix 3: `HOLE_INVALID`, `HEIGHT_OUTSIDE_SHELL`, `SUMMARY_INVALID`, `SHELL_INVALID`, `PEEL_EVENT_INVALID`, `PEEL_CONFIG_INVALID`. The loaders throw coded errors too and return deep copies.

## Testing
- Golden tests in `tests/golden/`: one file per contract, one test per case, numbers copied from the contract. Frozen. Fix-3 cases were added in a new pass; no old test was edited, except CON-OBS #11 to #14, which went from `test.todo` to real tests.
- Every bug goes into `BUGLOG.md` with a golden case. Review reports are kept in `reviews/` and `reports/`.
- Expected values for the real scenario come from an independent geometry script, not from the engine.
- Adversarial pass by a different worker in the last round, with a `BUGLOG.md` entry and a regression case for each bug.
- Browser checks for the app-only requirements, with screenshots in `reports/`.

## Risks
- The scene scale and the camera mounts are guesses. The guard stops mismatch, but cannot make the numbers true.
- Real scan numbers are not in the contracts. If the scene changes, only the data changes; the contracts stay.
- Rendering the peel, shadow look and projected views is the largest app work.
