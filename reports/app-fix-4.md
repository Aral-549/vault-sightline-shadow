# App fix 4

Response to `reports/adversarial-2.md` (sections 4 to 6). Changed: `app/`, `README.md`, this report. Not touched: `engine/`, `contracts/`, `tests/`, `BUGLOG.md`, `data/`, `.kiro/`.

## Finding to change

| Finding | Change | File |
|---|---|---|
| B1 (blocker) | The event list, chips, alerts and timeline bars use the model only when its scenario run worked (`model.runError` empty). Otherwise the panel says "Events not computed: <reason> (<code>)". "No gap of 0.4 s or more", "no data at this time" and "Showing the last valid result" can no longer appear without a valid earlier result. The red bar adds "Showing the last valid result" only when such a result exists. | `Hud.tsx` (`useValid`, `NotComputed`) |
| M1 | The scale note reads the basis and the uncertainty from the data: "Scale is a GUESS (+/-20%)" only while the basis is GUESS; another basis reads "Scale basis: X (...)"; a missing uncertainty reads "uncertainty unknown"; no silent 20 % fallback. | `Hud.tsx`, `store.ts` (type) |
| M2 | Legend line: "The 3D view is a demonstrative aid, not evidence. Each event keeps its camera name and time so a person can open the original frame." | `Hud.tsx` |
| M3a | Legend line: "Legs and arms are animation; only head, torso and hands follow what cameras saw." | `Hud.tsx` |
| M3b | Catmull-Rom control points: an end sample the engine did not observe is replaced by the neighbouring inner sample (the end sample is repeated). Separate masks for body (observed), head (head seen) and each hand (that hand seen). The ground speed that drives the walk cycle uses only ends that are seen. | `SubjectLayer.tsx` (`buildTrack`, `sample`) |
| M4 | One plain sentence, camera label, code once: "CAM 02 - far corner is outside the room (CAMERA_OUTSIDE_SHELL)." Used in the red bar, planner and event panel. Codes with no special sentence read "the engine rejected the data: <detail> (<code>)". | `engineBridge.ts` (`plainReason`), `Hud.tsx` |
| M5 | The store keeps `validCams`, the cameras of the last engine model that built. The CCTV view reads them, so a failed planner edit no longer moves the picture. The marker and sliders still show the edited camera. | `store.ts`, `App.tsx`, `Rig.tsx` |
| M6 | Header now reads "door pose at t (no effect on this grid today)". Checked true, see below. | `Hud.tsx` |
| README | 0:00 row tells the presenter to press Pause first. | `README.md` |
| M7, M8, M9 | Engine and process findings: not in scope here. | none |

## Checks

`python app/scripts/b1_check.py` (new, exit code 1 on a failure). It serves changed copies of the data through request intercepts; the files in `data/` are not edited. Result: **ALL PASS**, 24 checks.

| Check | Result |
|---|---|
| B1: scenario `factorApplied` 1.2 (scene 1.0). At 0, 9.5 and 22.5 s the page never contains "No gap", "no data at this time" or "Showing the last valid result". It says "Events not computed" with `SCALE_MISMATCH` and lists no events. | pass |
| B1: planner with a failed run on first load says no valid result | pass |
| M1: basis MEASURED in both files: no "GUESS", note reads "Scale basis: MEASURED". `scaleUncertainty` removed: "uncertainty unknown", no "20%". Normal data: "Scale is a GUESS (+/-20%)". | pass |
| M2, M3a lines present | pass |
| Normal run: 2 events, no engine error | pass |
| M4: CAM 02 moved to (5, 2.6, 5): "CAM 02 - far corner is outside the room (CAMERA_OUTSIDE_SHELL)." with the last valid result kept; no "cam2" and no doubled code | pass |
| M5: after that failed edit, the CCTV view of CAM 02 sits at (2.55, 2.6, 3.05), the valid mount | pass |
| M6: `computeCoverage` at door poses t = 0, 2.0, 5.6, 7.9, 9.5, 12.0 s: identical (floor 100 %, hands 92.9 %, blind area 0.13 m2) | pass |
| Console errors | none |

`python app/scripts/fix3_shots.py` rerun: events unchanged (A hands gap 7.9 to 11.6 s, `wardrobe`, CAM 02 at 7.8 s; B unobserved 21.4 to 24.8 s, `NO_COVERAGE`, CAM 01 at 21.3 s), synthetic outsideRoom still shows, duplicate subject id still `SUBJECT_INVALID`, `?render=points` and `?render=boxes` load. `tsc --noEmit` and `npm run build` pass.

Steps were run one at a time (build, then `b1_check.py`, then `fix3_shots.py`); each closed its browser and preview server. No browser process was left.

## Screenshots (`app/screenshots/`)
- `f4-events-not-computed.png`: scale mismatch, plain red bar, "Events not computed".
- `f4-planner-error.png`: failed camera edit, plain sentence, last valid result kept.
- `f3-*.png`: refreshed (orbit shadow, gap hands, observed, unobserved pin, outside room, error bar, render points, render boxes). The legend now shows the new notes.

## Not done or not checked
- M3b is checked by reading the code and by the existing run; no test compares the drawn path with and without unobserved neighbours. The effect is small (a few centimetres near the ends of a seen interval).
- Legs and arms stay animation. Only the wording is added.
- The mouse drag of the camera ball is still not scripted in `b1_check.py` (the store is set instead); it was scripted in `wiring_shots.py`.
- Not checked: other browsers, real GPU speed, touch. The red-pin and shadow visuals were looked at by eye on a few screenshots only.
- The Xbot licence is still unverified.
