# Contracts index

Scope of the demo: mode 1 (right-click peel), mode 2 (live blind-spot guard), mode 5 (camera-coverage planner).
Parked, do not add: mode 3, mode 4, DORI px/m, Honesty Score.

A contract is plain input -> expected output. The cases use small made-up rooms.
They do not use the real scan. Numbers were computed by hand and re-checked after review 1 (`CHANGELOG.md`). No engine has run them yet.

| ID | File | Module | Used by |
|---|---|---|---|
| CON-CAM | camera-conventions.md | axes, yaw, pitch, projection, tolerance | all |
| CON-VIS | visibility.md | is a world point seen by a camera, occluder poses | mode 2, mode 5 |
| CON-OBS | observed-rule.md | observed = 2+ of head, torso, hands; per-camera summaries; pin position | mode 2 |
| CON-GAP | gap-detector.md | BLIND_SPOT_GAP and SUBJECT_UNOBSERVED events | mode 2 |
| CON-COV | coverage-grid.md | % visible, blind area | mode 5 |
| CON-SCALE | scale-guard.md | refuse on scale mismatch | all |
| CON-RUN | run-scenario.md | `runScenario`, loaders (data names to contract names) | mode 2 |
| CON-PEEL | peel-state-machine.md | CCTV lock, peel, return | mode 1 |
| CON-HUMAN | human-sightline.md | dummy collision walk, dummy CCTV check, person-to-person sightline | dummy + POV |
| CON-UX | detroit-ux.md | Detroit dotted/Fresnel outline shader, peel timeline scrub, POV HUD | app |
| CON-INGEST | video-ingest.md | real video -> 3D room scan & CCTV 3D tracks, truthful scan viewer | scripts + app |
| CON-LIDAR | lidar-pipeline.md | mandatory pre-made 3D LiDAR/EgoBody scan + CCTV/mocap + clean HUD | scripts + app |
| CON-FORENSICS | detroit-forensics-v2.md | Free fly camera, blue scan mode, outer-contour multi-color people, multi-class object tracking | engine + scripts + app |
| CON-RECON3D | reconstruction-3d-v3.md | Full-body 3D human motion tracks, projective footage look, and non-box 3D object clusters | engine + scripts + app |

`CHANGELOG.md` lists every review finding and what was changed. `reports/contract-fix-3.md` maps review 1 findings (F1 to F21) to cases.

## Shared rules

- Units: metres, seconds in the scenario, whole milliseconds inside the engine.
- Coordinates: right-handed, Y up (see CON-CAM).
- Tolerance: one `EPS = 1e-9`, defined in CON-CAM, used by every boundary test.
- Ids are compared and sorted by code-point order of the string ("cam10" before "cam2").
- Engine functions take CONTRACT names (`vFovDeg`, `imageW`, `imageH`). The loaders in CON-RUN rename the data-file names (`fovDeg`, `resolution`, `pointsTransform.scaleRef`).
- The engine is pure TypeScript with no Three.js import.
- `engine/` holds engine code only. A script that reads files (such as `smoke.ts`, which imports `node:fs`) lives in `scripts/`, never in `engine/` (fix 3 F20). The engine worker moves `engine/smoke.ts` there.
- Golden tests live in `tests/golden/`. They are frozen: add cases, never edit or delete one.
- Expected values in `tests/golden/` come from these contracts or from an independent geometry script. They never come from running the engine.
- The scenario README's beat times are claims. No contract or golden test asserts them.
- Scene numbers (coverage %, cell counts) in `data/scene/README.md` use a 5 cm grid and the real scan. They are not an oracle for CON-COV.

## Error order (all engine functions)
When several errors apply, report the first:
1. `SCALE_MISSING`, `SCALE_INVALID`, `SCALE_MISMATCH` (only in `runScenario`, always first).
2. Shape errors: `SHELL_INVALID`, `CAMERA_INVALID`, `ROLL_UNSUPPORTED`, `CAMERA_DUPLICATE_ID`, `PROXY_INVALID`, `OCCLUDER_INVALID`, `POINT_INVALID`, `SUBJECT_INVALID`, `SAMPLES_INVALID`, `FLOOR_NOT_RECT`, `HOLE_INVALID`, `SUMMARY_INVALID`, `PEEL_CONFIG_INVALID`, `PEEL_EVENT_INVALID`.
3. Placement errors: `CAMERA_OUTSIDE_SHELL`, `CAMERA_INSIDE_OCCLUDER`, `FLOOR_RECT_OUTSIDE_SHELL`, `HEIGHT_OUTSIDE_SHELL`.
4. Result errors: `GRID_EMPTY`, `PIVOT_OFF_AXIS` (at `createPeel`).
Errors are never turned into "not visible" or "0 %".

## Decisions taken in these contracts (for the reviewer)

1. One shared `groupSeen`. A body group is seen when at least one of its points is SEEN by at least one camera. Groups: head (1 point), torso (1 point), hands (2 points).
2. The mannequin is drawn when `observed` is true (2+ of 3 groups seen). Two event kinds: `BLIND_SPOT_GAP` (hands unseen 400 ms or more) and `SUBJECT_UNOBSERVED` (not observed 400 ms or more). Head and torso seen, hands unseen: mannequin without hands and a gap. UI wording for `NO_COVERAGE`: "outside every camera's view", not "hidden by an object".
3. Samples with missing data are an error, never "unseen".
4. Points inside a solid box proxy, or inside a walkable-floor hole, are not counted in the coverage grid. `GRID_EMPTY` if either height has no point left.
5. Frames in `scenario.json` have `floorPos`, `headingDeg`, `handsWorld` (and head angles). Head and torso are derived as floorPos + 1.60 m and + 1.20 m (upright body), unless the frame gives them.
6. The wardrobe door is an oriented box (shape from the shell, motion from the scenario, joined by id). CON-VIS handles fixed and oriented boxes.
7. `scaleRef` is compared on `factorApplied` and `basis`, both exact. `scenario.json` already carries a top-level `scaleRef` of this shape.
8. The engine does not resample. Frames must be evenly spaced inside a presence span: a step is valid when `|step - 1000/hz| < 1` ms (fix 3 F1). A step 1 ms or more larger starts a new span. Spans and events use the unrounded period.
9. A pin sits where the person was last SEEN (or last observed). With no such moment the pin position is null and the UI shows "position unknown". The unseen ground-truth position is never used.
10. Per camera, a state is `SEEN`, `BLOCKED`, `INSIDE` or `OUT_OF_FRAME`. `INSIDE` counts as blocked; `OUTSIDE_SHELL` counts as `OUT_OF_FRAME`.

## Data the contracts follow
`data/scene/room-shell.json` (conventions verified against its README), `data/scenario/scenario.json` and spec.md section 5.

## Review
Reviewer: a human ticks "Reviewed by a human" in each contract. No box is ticked by the author.
