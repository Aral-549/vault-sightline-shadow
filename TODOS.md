# Vault Sightline -- Project Status, Handoff & TODOs

Branch: `gpu-splat-out`
Last verified: 2026-12-08

This file tracks everything completed across `CON-DETROIT2` and `CON-RECON3D`, known caveats, and next engineering tasks so a fresh session can continue cleanly without large chat history.

---

## Completed & Verified

1. **Contract-Driven Architecture & Engine (`engine/`, `contracts/`, `tests/golden/`)**
   - `contracts/detroit-forensics-v2.md` (`CON-DETROIT2`): tracked non-human objects, `DEFAULT_OBJECT_GAP_MS = 500`, `heldBySubjectId`.
   - `contracts/reconstruction-3d-v3.md` (`CON-RECON3D`): `Subject.motionClipFile`, `Camera.videoFile`/`maskFile`/`projRollDeg`, `TrackedObject.geometry` (`cluster` pointsRel capped at `MAX_CLUSTER_FLOATS = 6000`), `TrackedObject.staticInScan`.
   - `contracts/human-sightline.md` (`CON-HUMAN`): live person-to-person FOV frustum & sightlines.
   - `npm run typecheck`, `npm run test:golden` (10 files, 339/339 tests), and `npm run smoke` pass.

2. **3D Human Motion, Footage Projection & Non-Box Object Pipeline (`scripts/`)**
   - `scripts/pose_retarget.py` & `scripts/pose_extract.py`:
     - Multi-camera triangulated RTMW 133-keypoint 3D poses + One-Euro smoothing + floor-locked Mixamo IK exporting `motion_<subject>.json`.
     - Single-camera RTMW3D lifting for monocular CCTV (`ingest_cctv.py`), SMPL 24-joint retargeting for EgoBody (`ingest_egobody.py`), and multi-camera VGGT alignment (`ingest_smartspaces.py`).
     - Respects video stream `CAP_PROP_ORIENTATION_META` (`video_orientation_deg` / `rotate_frame_upright`) across extractors and SAM 2 tracking.
   - `scripts/sam2_track.py`:
     - Pass 1 extracts upright synchronized MP4s and locks continuous IoU-linked human tracks using `rtmlib` `Wholebody` (`YOLOX` + 133-kpt pose verification against `cam["resolution"]`).
     - Pass 2 runs `SAM 2.1 Tiny` (`facebook/sam2.1-hiera-tiny`, `bfloat16`, CPU state offload) well inside 4 GB RTX 2050 VRAM (`< 1 GB` peak), producing H.264 `media/<cam>_rgb.mp4` and `media/<cam>_mask.mp4`.
     - Open3D DBSCAN + `filterpy` 5 Hz Kalman smoother produces non-box `cluster` point clouds and `staticInScan` separation.

3. **Frontend Renderer (`app/src/`)**
   - `DetroitMaterial.ts` & `DetroitOutlineMaterial.ts`: Detroit-style tactical wireframe shader (`Blue Scan` / right-click toggle) + hardware stencil silhouette outlines (`stencilRef: 1`).
   - `FootageMaterial.ts`: `ProjectiveFootageMaterial` projecting multi-camera synchronized RGB + SAM 2 mask streams onto skinned Mixamo meshes with `3D + Line` | `3D Footage` | `Line Dummy` selector (`Hud.tsx`), `seeked` texture refresh, zero-bleed border foreground recovery, and `projRollDeg` support.
   - `TrackedObjectsLayer.tsx`: Non-box `THREE.ConvexGeometry` wireframe + point clusters for dynamic objects, plus optional `Static Obj` toggle.
   - `SubjectLayer.tsx`: Paused-head-freeze invariant (`maxDeltaPaused === 0` in Playwright), eye sightlines, and Mixamo clip playback.

4. **Ingested Scenes Checked Into `app/public/scenes/`**
   - `sentry_room` (Sentry4D Polycam room + 4 calibrated CCTVs + RTMW poses + SAM 2 masks + 10 objects)
   - `polycam_apt` (Apartment LiDAR + monocular security camera RTMW3D poses + dual-person SAM 2 masks + 8 objects)
   - `smartspaces_lab` (NVIDIA PhysicalAI-SmartSpaces `Lab_000` VGGT alignment + 4 CCTVs + SAM 2 masks + 10 objects)
   - `ego_seminar` and `ego_dlab` (EgoBody SMPL retargeted Mixamo clips + Blue Wireframe point clouds)
   - `hostel_real` (LiDAR scene)

---

## Open TODOs / Backlog

1. **Open Engine Item (`BUGLOG.md`)**
   - **M8:** Fix float noise in span `endMs` at 15/30/60 Hz (`tests/golden/run-scenario.test.ts` #13g currently marked `Status: open` in `BUGLOG.md`).

2. **Sentry4D Clickable CCTV Camera Viewport vs Texture Roll (`sentry_room`)**
   - Currently `room-shell.json` keeps `rollDeg: 0` (`CON-CAM` constraint) and stores raw camera roll (`6.4..12.6 deg`) in visual-only `projRollDeg` so `ProjectiveFootageMaterial` aligns pixel-accurately.
   - **TODO (optional):** In `scripts/ingest_sentry.py`, geometrically un-roll `cam1..4` MP4 frames by `-roll` during preprocessing (or keep un-rolled proxy clips) if clicking `CAM 01..04` should also match the horizon level without relying on `projRollDeg`.

3. **Per-Subject Multi-Object Mask Channels (Dense Overlap Polish)**
   - Currently `sam2_track.py` exports a merged single-channel binary foreground mask (`cam*_mask.mp4`). When two people cross closely (`polycam_apt`) or a Mixamo mesh hip is wider than the human silhouette, a single binary mask cannot stop subject B's sleeve edge from sampling subject A if overlapping.
   - **TODO (optional):** Pack up to 3 subject masks into `R`, `G`, `B` channels of `<cam>_mask.mp4` and bind per-subject channel index in `ProjectiveFootageMaterial`.

4. **Runtime Ingest UI & Planner Controls (`app/src/Hud.tsx`, `scripts/ingest_server.py`)**
   - **TODO:** Wire `ingest_server.py` progress streaming into the `+ Import` modal (`Hud.tsx`) and persist user calibration tweaks (`yaw/pitch/pos/fov`) cleanly back to `room-shell.json`.
   - **TODO:** Add per-scene calibration presets or quick camera alignment nudge controls directly in the `3D Footage` toolbar so manually `GUESS`-calibrated scenes (`polycam_apt`) can be fine-tuned visually without re-running Python.

5. **Production Bundle Hygiene (`app/dist/`)**
   - Verify static deployment works cleanly from `cd app && npm run build && npx vite preview --host 127.0.0.1 --port 4173`.
   - Add an automated npm script / Playwright smoke check in CI for headless WebGL UI verification (`consoleErrors === 0`, `maxDeltaPaused === 0`).

---

## Quick Verification & Environment Notes

- **Python CV environment (`gpu-env310` on RTX 2050 4 GB):**
  - Keep `torch==2.3.1+cu121`, `torchvision==0.18.1`, `numpy==1.26.4`, `onnxruntime-gpu==1.18.0`, and `sam-2==1.0` (`@ ff9704fc0ebe9b555f41cde1449e2b06de4427dd`, `SAM2_BUILD_CUDA=0 --no-build-isolation`).
- **Commands:**
  ```bash
  npm run typecheck
  npm run test:golden
  npm run smoke
  cd app && npm run build
  cd app && npx vite preview --host 127.0.0.1 --port 4173
  ```
