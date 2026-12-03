# App wiring: engine in the app

Scope: `app/` only. Engine, contracts, tests and data were not edited. Views are renders of the room scan, not camera footage. Scale is a GUESS (+/-20%). No ceiling scan, guessed camera mounts, box proxies.

## What is wired

| Part | How | Files |
|---|---|---|
| Engine import | Vite alias `@engine` to `engine/index.ts`. `tsc --noEmit` passes on the engine under the app's strict settings. | `app/vite.config.ts`, `app/tsconfig.json` |
| One bridge | `EngineModel` runs `loadScene`, `loadScenario`, `runScenario`, builds the posed proxies per time (`occluderProxy`), calls `pointStatePrepared`, `observePrepared`, `computeCoverage`. No visibility rule is written in the app. | `app/src/engineBridge.ts` |
| Shadows | Each room surface (floor, 4 walls, top of each furniture box) is sampled on a 5 cm grid with `pointStatePrepared` against the box proxies. A cell no camera SEES is slate with a crimson edge and a hatch. Cells inside a solid are skipped. Rebuilt when a camera moves or the wardrobe door pose changes by about 1 degree. Off in the locked CCTV view, fades in with the peel (instant with reduced motion). | `app/src/Shadows.tsx` |
| Subjects | Dummy drawn only while the engine says observed (both neighbouring samples observed). Otherwise it is hidden, not animated, and a red pin (diamond, stem, floor ring, label) sits at the engine's pin position (`runScenario` frame `pin`). No pin when the engine has no last observed position. | `app/src/SubjectLayer.tsx` |
| Hands | Hands and arm reach are driven only while `observePrepared().hands.seen` is true. Otherwise the hands are scaled away, arms stay on the clip (rest), no IK, and the UI says "hands not seen". The code reads a per-hand pair `[left, right]`; today both entries come from the one group flag. Switch when the engine adds the per-hand flags. | `engineBridge.ts` (`FrameInfo.handsSeen`), `SubjectLayer.tsx` |
| Mode 2 events | Timeline bars (hatched = `BLIND_SPOT_GAP`, solid = `SUBJECT_UNOBSERVED`), an event list (click seeks), a live alert from 0.4 s into an event, per-subject status chips, a small pin at the last observed hand position during a hands gap. Camera names and blocker names come from the engine ids and the shell labels. `NO_COVERAGE` reads "outside every camera's view". | `app/src/Hud.tsx` |
| Mode 5 planner | Open "Planner". Drag a white camera ball in Orbit view (mouse drag on its mount plane) or use yaw and pitch sliders. The engine rebuilds shadows, events and `computeCoverage`. Outside the shell the engine error is shown and the last valid result stays (never clamped). | `Room.tsx` (`Marker`), `Hud.tsx` (`Planner`), `App.tsx` (`useEngineSync`) |
| Errors | Any `EngineError` code is shown in a red bar. `SCALE_MISMATCH` and the like draw no subject at all. | `App.tsx`, `Hud.tsx` |
| Flags | `?render=points` (default) draws the scan points. `?render=boxes` hides them. `?quality=low` skips postprocessing. `?assume=seen` is a labelled DEMO flag (off by default, UI shows a DEMO line, engine ignored). Reduced motion: peel, glides and the shadow fade are instant cuts. | `store.ts`, `visibility.ts` |

## Events seen on screen (headless run, `scripts/wiring_shots.py`)

| Subject | Type | Time | Blocker (engine id, UI label) | Last observed by |
|---|---|---|---|---|
| Subject A | BLIND_SPOT_GAP (hands) | 7.9 to 11.6 s (3.7 s) | `wardrobe`, "hidden by Wardrobe body" | CAM 02 - far corner at 7.8 s, pin (1.13, 1.09, 2.61) |
| Subject B | SUBJECT_UNOBSERVED | 21.4 to 24.8 s (3.4 s) | `NO_COVERAGE`, "outside every camera's view" | CAM 01 - door corner at 21.3 s, pin (1.88, 0.00, 0.38) |

Same as `reports/engine-smoke.md`. At 9.5 s Subject A is drawn without hands (status chip "observed, hands not seen"). At 22.5 s Subject B has no body, only the pin.

Planner run (real mouse drag of CAM 02 from (2.55, 2.6, 3.05) to (1.20, 2.6, 2.00), door pose at 2.0 s):

| | Seen floor | Seen hands (1.05 m) | Blind area hands |
|---|---|---|---|
| Before | 100.0 % | 92.9 % | 0.13 m2 |
| After | 100.0 % | 78.6 % | 0.38 m2 |

Moving CAM 02 to x 5, z 5 gave `CAMERA_OUTSIDE_SHELL: cam2` in the red bar; the old result stayed.

## Screenshots (`app/screenshots/`)

- `w-cctv.png`: locked CCTV, no shadow, events visible.
- `w-peel-shadow.png`: right after the peel, shadow fading in.
- `w-orbit-shadow.png`: whole room with shadows, event bars on the timeline.
- `w-gap-hands.png`: 9.5 s, Subject A without hands, alert and hands pin.
- `w-unobserved-pin.png`: 22.5 s, Subject B pin, no body, alert.
- `w-observed.png`: 3.5 s, body drawn while observed.
- `w-render-boxes.png`: `?render=boxes`.
- `w-planner-before.png`, `w-planner-after.png`, `w-planner-error.png`: planner.

Made headless with software GL (`python app/scripts/wiring_shots.py`); the browser and the preview server are closed by the script.

## Not done or not checked

- Per-hand flags: the engine gives one hands flag, so both hands switch together. Head and torso flags are not used.
- Slow-down before sharp turns and the One Euro filter: not done (the Catmull-Rom smoothing from before stays).
- Shadows are on the room surfaces and furniture tops only. Furniture sides, the door leaf and the ceiling are not shaded. Shadow cells are 5 cm and look blocky.
- The pin position is the engine's. A pin shows only where the engine has a last observed position.
- Not checked: other browsers, real GPU speed, touch input, the ceiling (not scanned). The whole HUD re-renders every frame (fine here, not tuned).
- Engine numbers were not checked against an independent geometry script. The shadow grid (5 cm) and the planner grid (25 cm) differ on purpose.
- Planner drag moves a camera in x and z only; height, FOV and roll are fixed.
