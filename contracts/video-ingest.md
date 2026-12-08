# CON-INGEST: real video -> 3D room bundle & tracked CCTV scenario

## Purpose
Defines the real Input -> Output pipeline (`scripts/ingest_room.py`, `scripts/ingest_cctv.py`, `scripts/ingest_server.py`) and the truthful scan-first viewer behavior (`app/`).
Replaces hardcoded synthetic furniture (`?render=pbr`) as the default view with the actual reconstructed 3D scan from any user-provided input video, while keeping `engine/` contracts (`CON-CAM` through `CON-HUMAN`) intact.

## Inputs
1. **Room video (`ingest_room.py`):**
   - `--video <path>`: readable video file (`.mp4`, `.mov`, `.mkv`, `.webm`), at least `4` sharp frames.
   - `--name <scene_id>`: alphanumeric/dash/underscore id (non-empty).
   - `--frames <N>`: integer in `4..60` (default `30`).
   - `--points <M>`: max points in `points.bin` (default `400000`, min `10000`).
   - `--cam-height <metres>`: finite positive reference height (`1.5` default) or `--scale-factor <f>` (`> 0`).
2. **CCTV clip (`ingest_cctv.py`):**
   - `--video <path>`: static-camera video file.
   - `--scene <scene_dir>`: directory containing valid `room-shell.json`.
   - `--cam <camId>`: id of a camera inside `room-shell.json`.
   - `--fps <hz>`: integer in `1..30` (default `10`).
   - `--score-thr <f>`: detector confidence threshold in `(0.1, 0.99)` (default `0.7`).

## Outputs
1. **Scene bundle (`app/public/scenes/<name>/`):**
   - `points.bin`: 16 bytes/point (`float32 x,y,z + uint8 r,g,b + pad`), aligned right-handed Y-up (`y=0` floor, room min at `(0,0,0)`).
   - `room-shell.json`: passes `engine/loadScene` (`scaleRef`, `shell`, `furniture` clusters labelled `Object N (scanned cluster)` with `basis: "SCAN_CLUSTER"`, empty `occluders: []` unless explicitly defined, and valid corner `cameras` inside `shell`).
   - `cameras_vggt.json`: solved per-frame camera extrinsics/intrinsics in aligned room coordinates.
   - `ingest_stages.jsonl`: structured JSONL stage log (`extract`, `vggt`, `align`, `shell`, `export`).
   - `preview.png` & `ingest_report.json`.
   - Updates `app/public/scenes/index.json` manifest (`[{ id, label, createdAt, points, hasScenario }]`).
2. **Tracked CCTV scenario (`app/public/scenes/<name>/scenario.json`):**
   - Passes `engine/loadScenario` and `engine/runScenario` against that scene's `room-shell.json`.
   - Uses identical `scaleRef` (`factorApplied`, `basis`) from `room-shell.json`.
   - Emits frames ONLY when a person is confidently detected and projects inside/near the room floor (`y = 0`); omits unobserved stretches rather than hallucinating trajectories.
3. **Truthful scan viewer (`app/`):**
   - Default `renderMode()` is `'scan'` (renders the actual `points.bin` scan without SSAO black-speckle artifacts and without fake PBR beds/desks/LED cove strips; `?render=pbr` remains opt-in for legacy demo).
   - Loads `?scene=<id>` (or root fallback) and exposes a Scene Switcher + local `+ Import Video` panel backed by `scripts/ingest_server.py`.

## Behavior cases (input -> expected output)
| # | Input | Expected output | Notes |
|---|---|---|---|
| 1 | `ingest_room.py` on valid room video (`--video room.mp4 --name hostel`) | Creates `scenes/hostel/{points.bin, room-shell.json, preview.png, ingest_report.json, ingest_stages.jsonl}` and registers `hostel` in `scenes/index.json`; `loadScene` + `validateCameras` pass | Real colored scan points aligned Y-up, floor `y=0` |
| 2 | `ingest_room.py` on existing `room-scan/gpu/out/points.ply` (or `6091370112382673520.mp4`) | VGGT camera-0 `(X, Y, Z)` transformed via `diag(1, -1, -1)` before RANSAC floor & PCA wall alignment; `det(R) = +1` (no mirror flip) | Preserves true left/right room layout |
| 3 | `ingest_room.py` on missing/corrupt video or `< 4` usable frames | Fails cleanly with `SHELL_INVALID` in `ingest_stages.jsonl` and non-zero exit; writes no broken `room-shell.json` | Never writes an empty or unaligned shell |
| 4 | `ingest_room.py` with `--cam-height 1.6` vs `--scale-factor 2.0` | Sets `scaleRef.basis = "MEASURED"` when `--scale-factor` is provided, `"GUESS"` otherwise; scales `points.bin`, `shell`, `furniture`, and `cameras` consistently | Prevents `SCALE_MISMATCH` |
| 5 | `ingest_cctv.py` on static CCTV clip where person walks across floor then leaves frame for 2 s | `scenario.json` has `hz: 10`, matching `scaleRef`, frame step `0.1 s`, gap omitted (not interpolated across the 2 s absence); `runScenario` emits `SUBJECT_UNOBSERVED` during absence | Zero hallucinated poses while unobserved |
| 6 | `ingest_cctv.py` on empty video (0 people detected) | Writes valid `scenario.json` with `subjects: []` and logs `detections: 0`; app loads room + Probe Dummy cleanly | Never crashes `loadScenario` |
| 7 | Open `app/` with no `?render=` query parameter | `renderMode() === 'scan'`: displays real `points.bin` scan without SSAO speckle and without fake PBR furniture or cove strips | Matches original video faithfully |
| 8 | Select another scene from Scene Switcher (`?scene=hostel`) | Reloads `scenes/hostel/{points.bin, room-shell.json, scenario.json}` cleanly, clamps `ProbeDummy` inside new `shell`, recomputes `EngineModel` | No stale points or subjects from previous scene |

## Edge cases that must be covered
- Video with no CUDA available (`ingest_room.py`): fail explicitly with clear error instead of hanging on CPU.
- Person bounding box partially clipped at bottom of frame or ray nearly parallel to `y = 0` (`dir.y >= -0.02`): skip/drop frame cleanly rather than projecting `floorPos` 100 m away (`FLOOR_POS_INVALID`).
- Multiple people crossing paths in CCTV: deterministic nearest-neighbor / IoU tracking keeps stable IDs (`subject_a`, `subject_b`, ...).
- Scene without `scenario.json`: viewer loads room scan + `ProbeDummy` + `Shadows` normally with `subjects = []`.

## Explicitly out of scope
- Full multi-view photorealistic mesh texturing or hallucinating unseen backs of furniture (unseen areas stay dark/empty).
- Real-time browser-side WebGPU VGGT inference (inference runs locally on RTX 2050 via Python CLI / local server).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Verified against real video and golden/integration tests
