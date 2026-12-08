# CON-LIDAR: mandatory pre-made 3D scan & EgoBody/CCTV pipeline

## Purpose
Contract for `scripts/ingest_lidar.py`, `scripts/ingest_egobody.py`, and the `.glb` LiDAR mesh environment loader in `app/`.
Replaces monocular room guessing with real metric 3D scans (`scene.glb` + mesh-derived `room-shell.json`) paired with either static CCTV video (`ingest_cctv.py`) or EgoBody paired mocap/camera sequences.

## Inputs
1. **`ingest_lidar.py`:**
   - `--scan <path>`: `.glb` / `.gltf` / `.obj` / `.ply` pre-made 3D scan (must exist and contain `>= 500` vertices).
   - `--name <scene_id>`: `[A-Za-z0-9_-]{1,64}`.
   - `--scale <float>`: optional multiplier (default `1.0` for true metric LiDAR scans; basis `LIDAR_SCAN`).
2. **`ingest_egobody.py`:**
   - `--egobody-dir <dir>`: directory containing `scene_mesh.zip`, `calibrations.zip`, `kinect_cam_params.zip`, `transf_matrices_all_seqs.pkl`, `smpl_camera_wearer_val.zip`, `smpl_interactee_val.zip`, `data_info_release.csv`.
   - `--recording <name>`: recording id (e.g., `recording_20220315_S21_S30_05`).
   - `--name <scene_id>`: output scene id.
3. **Viewer (`app/`):**
   - Scene bundle with `scene.glb` (or fallback `points.bin`) + `room-shell.json` + optional `scenario.json`.

## Outputs
- Scene directory `app/public/scenes/<name>/`:
  - `scene.glb`: centered and floor-aligned (`y = 0`, min X/Z at `(0, 0)`) textured 3D mesh for Three.js `useGLTF`.
  - `room-shell.json`: valid against `engine/loadScene` (`scaleRef.factorApplied: 1.0`, `pointsTransform.scale: 1.0`, mesh-derived `shell`, `furniture` clusters, valid `cameras`).
  - `scenario.json` (for EgoBody or after `ingest_cctv.py`): valid against `engine/loadScenario` + `engine/runScenario`.
  - `preview.png`, `ingest_report.json`, `ingest_stages.jsonl`, plus entry in `app/public/scenes/index.json`.

## Behavior cases (input -> expected output)
| # | Input | Expected output | Notes |
|---|---|---|---|
| 1 | `ingest_lidar.py --scan apartment_lidar_scan_with_polycam.glb --name polycam_apt` | Applies GLTF node matrix (`-90 deg X` Z-up -> Y-up), shifts floor `y=0` and min XZ to `(0,0)`, writes aligned `scene.glb` + `room-shell.json` (`~4.6 x 2.8 x 9.3 m`); `loadScene` + `validateCameras` pass | True metric LiDAR scale preserved (`factorApplied: 1.0`) |
| 2 | `ingest_lidar.py` on missing/corrupt scan or `< 500` vertices | Throws `SHELL_INVALID`, logs error in `ingest_stages.jsonl`, non-zero exit | Never writes broken scene |
| 3 | `ingest_egobody.py --recording recording_20220315_S21_S30_05 --name ego_seminar` | Extracts paired room mesh + textured `.glb`, transforms `kinect_master`/`sub_*` cameras into aligned room space, converts `smpl_camera_wearer` & `smpl_interactee` 30fps joints -> `scenario.json`; `runScenario` passes | Real matched room + cameras + 2 real people |
| 4 | `ingest_egobody.py` with unknown `--recording` | Throws `SHELL_INVALID` with available recording hint | Fail fast |
| 5 | `app/` loads scene containing `scene.glb` (`?scene=polycam_apt`) | Renders textured `scene.glb` mesh directly (`RoomMesh`), keeps `Shadows`, `DetroitMaterial` silhouettes, `ProbeDummy`, and `CON-HUMAN` active | Zero fake PBR boxes or dot noise |
| 6 | Default HUD state | Wall-of-text limits card collapsed behind `? Info` button; screen stays unobstructed | ADHD-clean workspace |

## Edge cases that must be covered
- GLB with hierarchical node transforms (`Sketchfab_model` Z-up -> Y-up rotation): baked cleanly into aligned mesh transform so Three.js `scene.glb` matches `room-shell.json` coordinates 1:1.
- EgoBody camera extrinsics pointing slightly outside noisy mesh bounds: clamp or check `inShell` and report/adjust only if mesh boundary quantile clipped a corner mount (`CAMERA_OUTSIDE_SHELL` never silently hidden).
- Very large `.glb` (> 150k triangles): simplify/pack cleanly if needed (`gltfpack` or mesh decimation) or preserve textures smoothly.

## Explicitly out of scope
- Monocular video-only room invention (legacy fallback `ingest_room.py` remains only as an optional script, no longer the default workflow).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Verified against Polycam GLB, EgoBody sequence, and Mixkit CCTV clip
