# App: Vault Sightline Shadow (views, peel, timeline)

Vite + React + TypeScript + Three.js (react-three-fiber, drei, postprocessing). Offline: no CDN, no fonts, no sign-in.

## Run

```powershell
cd app
npm install
npm run build          # copies points.bin, room-shell.json, scenario.json (if present) into public/, then builds dist/
npx vite preview --host 127.0.0.1 --port 4173   # open http://127.0.0.1:4173/
npm run dev            # dev server instead
python scripts/shots.py  # headless screenshots into screenshots/ (needs python playwright)
```

`?quality=low` or the "Low quality" checkbox turns postprocessing off (no SSAO, pixel ratio 1).

## Views and keys

| Key | View |
|---|---|
| 1 or CAM 01 / CAM 02 | CCTV, locked to the pose and FOV in room-shell.json |
| 2 | Person POV, 1.6 m eye. Click, mouse look, W A S D, Shift = run |
| 3 | Orbit. Drag, wheel zoom |
| Right-click in CCTV | Mode 1 peel: freeze, glide 20 deg off-axis in 350 ms (cubic ease-out) |
| Esc or "Return to CCTV" | back to the CCTV pose in 300 ms, playback resumes |

View changes glide for 1.5 s. With `prefers-reduced-motion` every move is an instant cut.

## Seams for later work

- `src/visibility.ts`: `VisibilityProvider.isPointSeen(point, cameras, occluders, t)`. Stub returns `unknown`. The engine plugs in here. No visibility math is in the app.
- `src/SubjectLayer.tsx`: loads `scenario.json` if present (copied from `data/scenario/`), skips it if not. Draws a body only for `seen`, a red diamond pin for `unseen`, a faint floor ring for `unknown`.
- Planner panel: placeholder in `src/Hud.tsx`.
- Master clock: `time` in `src/store.ts`, driven by `Rig` and the scrubber.

## Honesty and limits

The views are renders of a room scan, not camera footage. Scale is a guess (+/-20%). The ceiling was not scanned (2.7 m assumed). Camera mounts are guessed. Furniture boxes are proxies. The point cloud is looks only. The "Not observed" legend is in the UI; the shadow itself is not drawn yet (waits for the engine).

## Not done / known

- No shadow rendering of blind spots yet (needs engine output).
- SSAO is the postprocessing SSAO effect, tuned only by eye in a software renderer.
- Bundle is one 1 MB chunk.

## Dummy (SubjectLayer)

Rigged grey mannequin `public/models/Xbot.glb` (three.js r160 example model, copied from the three.js repo, no sign-in). Licence: the three.js repo is MIT, but this model looks to come from Adobe Mixamo (bone names `mixamorig:`), whose terms are separate. Not verified here. Check before any public release; swap to another model if unsure. Material is replaced by plain grey, no face, skin or hair colour.

Motion: Catmull-Rom smoothing of the 10 Hz points, idle/walk/run crossfade 0.25 s, walk rate = ground speed / 1.3 m/s, damped turns, lean into turns, turn-in-place stepping, breathing, head look-at blended, ankle ground snap plus foot pinning with CCD, arm swing from the clip and CCD arm IK toward `handsWorld` (0.3 s blend in/out, only when a hand is away from the body or above 1.0 m), head follows `headYawDeg` / `headPitchDeg`.

Honesty switch: a body is drawn only when `VisibilityProvider` says `seen`. The stub says `unknown` (faint floor ring, no body). Demo only: open `?assume=seen` to see the dummy (UI shows a DEMO line), `?assume=unseen` for the red diamond pin. UI note: "Pose is illustrative, from tracked points."

Not done: slow-down before a sharp turn (position comes from the scenario, not from the body), One Euro filter (Catmull-Rom only), foot IK is simple (CCD, no knee pole), WALK_SPEED 1.3 is tuned by eye. `python scripts/dummy_shots.py` makes `screenshots/dummy-walk.png` and `dummy-reach.png`.

## Engine wiring

The app imports `../engine` through the `@engine` alias (`src/engineBridge.ts` is the only bridge). Shadows, the subject-or-pin switch, hands, Mode 2 events and the Mode 5 planner all come from the engine. See `reports/app-wiring.md`. `?assume=seen` is now only a labelled DEMO switch. `?render=boxes` hides the scan points. `python scripts/wiring_shots.py` makes the `w-*.png` screenshots.
