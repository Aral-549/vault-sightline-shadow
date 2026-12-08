# CON-RECON3D: Full-body 3D human motion tracks, projective footage mode, and non-box 3D tracked object clusters

## Purpose
Contract extending `CON-FORENSICS` for `engine/trackedObjects.ts`, `scripts/` (GPU RTX 2050 4 GB pipeline using `rtmlib`, `SAM 2.1 Tiny`, `Open3D`, `norfair`, `filterpy`), and `app/` (`SubjectLayer.tsx`, `TrackedObjectsLayer.tsx`):
1. Store and validate optional 3D articulated bone keyframe tracks (`motionClip`) and Mixamo bone poses so subjects match real video motion (crouching, sitting, arm bending, walking, head turns) instead of generic clip blending alone.
2. Support an optional **3D Footage / Hybrid** subject look alongside the Detroit stenciled silhouette (`'outline' | 'footage' | 'hybrid'`) using calibrated per-camera RGB/mask projection (`uVideo`, `uMask`, `uCamDepth`, `uCamViewProj`) or fitted GLB avatars when available.
3. Replace coarse wireframe AABB boxes on tracked objects with segmented 3D point clusters and convex hull geometry (`geometry: { kind: 'cluster', pointsRel }`), distinguish static room-scan furniture from moved/held items (`staticInScan`), and prevent detector-dropout flicker by emitting smoothed Kalman/SAM2 continuous timestamps (`dt <= 200 ms <= DEFAULT_OBJECT_GAP_MS`).

## Inputs
- `Subject` (extended optionally inside `scenario.json` or referenced relative JSON clip):
  - `motionClipFile?`: relative filename under scene folder (e.g. `motion_subject_a.json`), containing `{ name, fps, times: number[], tracks: { name: string, type: 'vector' | 'quaternion', values: number[] }[] }`.
  - Falls back to legacy `floorPos` + `headingDeg` + `handsWorld` animation whenever absent.
- `RoomShell.cameras[]` (extended optionally):
  - `videoFile?`: relative MP4 path under scene folder for live projective footage shading.
  - `maskFile?`: relative grayscale/alpha MP4 path of tracked person masks under scene folder.
- `TrackedObject` (extended optionally inside `scenario.json`):
  - Existing required fields (`id`, `category`, `frames[]`), keeping `DEFAULT_OBJECT_GAP_MS = 500` ms unchanged (`CON-FORENSICS`).
  - `staticInScan?`: boolean (`true` if surface-distance median to static room scan is `< 0.05` m and object did not move `>= 0.25` m).
  - `geometry?`: `{ kind: 'cluster', pointsRel: number[] }` — flat `[x0, y0, z0, x1, ...]` coordinates relative to object anchor `pos` (`length % 3 === 0`, finite numbers, non-empty, capped `<= 6000` floats = 2000 points).

## Outputs
- `observeObjectsAt(world, cameras, trackedObjects, tMs, maxGapMs?) -> TrackedObjectState[]`:
  - Preserves all existing fields (`state`, `observed`, `pos`, `size`, `yawDeg`, `heldBySubjectId`, `seenByCams`, `blockerId`, `pin`) and adds `geometry: obj.geometry ?? null` and `staticInScan: obj.staticInScan ?? false`.
  - Invalid `geometry` (`kind !== 'cluster'`, non-array `pointsRel`, length empty or not divisible by 3, non-finite coordinate) throws `SUBJECT_INVALID`.
- Frontend `SubjectLayer`:
  - Applies deterministic `mixer.setTime(app.time)` for `motionClip` tracks when present, preserving `maxDeltaPaused === 0` when timeline is paused.
  - Exposes `avatarMode` (`'outline' | 'footage' | 'hybrid'`) cleanly while respecting `CON-OBS` body-part visibility cuts.
- Frontend `TrackedObjectsLayer`:
  - Renders `geometry.kind === 'cluster'` as `THREE.Points` + `ConvexGeometry` wireframe shell at `pos` when `observed === true` (and falls back to `BoxGeometry` wireframe when `geometry` is null).

## Behavior cases (input -> expected output)
| # | Input | Expected output | Notes |
|---|---|---|---|
| 1 | `TrackedObject` with valid `geometry: { kind: 'cluster', pointsRel: [0,0,0, 0.2,0.3,0.1, ...] }` and `staticInScan: false`, observed at `tMs = 500` | `observed: true`, `state: 'OBSERVED'`, `geometry` preserved cleanly, `staticInScan: false` | Renders 3D point cluster + convex hull in UI |
| 2 | `TrackedObject` with `staticInScan: true`, observed | `observed: true`, `staticInScan: true` propagated so renderer avoids covering static scan furniture | Keeps engine visibility contract untouched |
| 3 | `TrackedObject` with malformed `geometry.pointsRel: [0, 1]` (not divisible by 3) or `[NaN, 0, 0]` or `[]` | Throws `SUBJECT_INVALID` | Validates object cluster geometry before visibility |
| 4 | `TrackedObject` with continuous `5 Hz` (`200 ms`) tracked frames bridging a 1-frame detector miss via Kalman/SAM2 coasting across `[0.0 .. 1.0]` | Every timestamp `tMs in [0..1000]` interpolates cleanly (`span <= 500 ms`) with zero `NO_COVERAGE` flicker | Keeps `DEFAULT_OBJECT_GAP_MS = 500` invariant intact |
| 5 | `TrackedObject` omitted `geometry` and `staticInScan` (legacy `CON-FORENSICS` object) | `geometry: null`, `staticInScan: false`; behaves identically to `CON-FORENSICS` | 100% backward compatibility |
| 6 | Subject with `motionClipFile` paused at `t = 2.0 s` over `900 ms` | Bone quaternions and positions remain bit-identical across frames (`maxDeltaPaused === 0`) | Paused animation freeze invariant |

## Edge cases that must be covered
- `pointsRel` exceeding `6000` floats (`> 2000` points): fail fast with `SUBJECT_INVALID` to protect GPU memory.
- Collinear/planar `< 4` unique vertices in `ConvexGeometry` on the frontend: catch degenerate hull gracefully and render point cloud + minimal bounding edges without throwing WebGL/Three errors.
- Missing optional `videoFile` / `maskFile` or paused `HTMLVideoElement` seek: footage mode falls back gracefully to smoky silhouette fill or latest valid frame without blocking render loop.

## Explicitly out of scope
- Cloud GPU training or changing pure TypeScript engine raycast occlusion rules (`CON-VIS`).
- Removing frozen golden test assertions in `tests/golden/`.

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
