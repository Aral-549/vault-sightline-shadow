# CON-FORENSICS: Free fly camera, blue scan mode, multi-color Connor silhouettes, and open-class object tracking

## Purpose
Contract for `engine/trackedObjects.ts`, open-class COCO object tracking in `scripts/`, and the Detroit forensic viewer upgrades in `app/`:
1. Replace default `Probe Dummy` HUD clutter with a game-like `Free` fly camera (`WASD`, `Space`/`C`, `Shift`, click mouse-look) while preserving `Subject POV` (`CON-HUMAN` person-to-person FOV).
2. Right-click toggles/peels into the cold-blue dotted/lined reconstruction world (`scanAnalysis`) across `Free`, `Subject POV`, `Orbit`, and `CCTV` (`CON-PEEL`).
3. Render characters using outer-contour geometry only (`Beta_Surface`, hiding internal joint spheres), distinct per-person colors (Gold, Cyan, Emerald, Violet), and chromatic R/G shimmer when partially observed.
4. Track any recognizable COCO/dataset object class (`trackedObjects`) without hardcoding categories, test object visibility strictly in pure TS (`observeObjectsAt`), and render observed objects in crimson-red (`#ef4444`) dotted contour outline.

## Inputs
- `world`: `{ shell: Box, proxies: Proxy[] }` (`CON-VIS`).
- `cameras`: `Camera[]` (`CON-CAM`).
- `trackedObjects`: `TrackedObject[]`:
  - `id`: non-empty unique string
  - `category`: non-empty COCO/dataset class string (never hardcoded to a single item)
  - `label?`: display string
  - `frames`: sorted `{ t: number, pos: Vec3, size: Vec3, yawDeg?: number, heldBySubjectId?: string | null }[]` (`t >= 0`, `size` components `> 0`)
- `tMs`: finite integer/float milliseconds (`>= 0`).
- `maxGapMs`: optional finite interpolation cap `>= 0` (default `500` ms).

## Outputs
- `observeObjectsAt(world, cameras, trackedObjects, tMs, maxGapMs?)` -> `TrackedObjectState[]`:
  - If observed by `>= 1` camera at `tMs`:
    `{ id, category, label, state: 'OBSERVED', observed: true, pos, size, yawDeg, heldBySubjectId, seenByCams, blockerId: null, pin: null }`
  - If unobserved at `tMs` (occluded, out of frame, outside shell, or timestamp outside/across gap `> maxGapMs`):
    `{ id, category, label, state: 'UNOBSERVED', observed: false, pos: null, size, yawDeg: 0, heldBySubjectId: null, seenByCams: [], blockerId, pin: lastSeen | null }`
    where `lastSeen = { pos, camId, tMs } | null` from the latest prior frame `<= tMs` observed by any camera.

## Behavior cases (input -> expected output)
Test room: `shell min (0,0,0), max (6,3,6)`. Camera `cam1` at `(0.5, 2.5, 0.5)` looking into `(3, 0.5, 3)`. Proxy wall `pillar` at `min (2.8,0,2.8), max (3.2,2.2,3.2)`.
| # | Input | Expected output | Notes |
|---|---|---|---|
| 1 | `backpack` at `(1.5, 0.0, 1.5)`, size `[0.35, 0.5, 0.3]`, `t = 1.0`, inspected at `tMs = 1000` | `state: 'OBSERVED'`, `observed: true`, `seenByCams: ['cam1']`, `pos: [1.5, 0, 1.5]`, `pin: null` | Open view of center `[1.5, 0.25, 1.5]` |
| 2 | `chair` at `t=0.0` observed `(1.5,0,1.5)`, then at `t=1.0` behind `pillar` at `(4.5,0,4.5)`, inspected at `tMs = 1000` | `state: 'UNOBSERVED'`, `observed: false`, `pos: null`, `blockerId: 'pillar'`, `pin: { pos: [1.5,0,1.5], camId: 'cam1', tMs: 0 }` | Never exposes hidden ground-truth `pos` |
| 3 | Samples at `t=0.0` and `t=0.4` (`400ms <= 500ms`), inspected at `tMs = 200` | Linearly interpolated pose tested against `cam1` (`0.5` blend) | Smooth playback between keyframes |
| 4 | Samples at `t=0.0` and `t=2.0` (`2000ms > 500ms`), inspected at `tMs = 1000` | `state: 'UNOBSERVED'`, `observed: false`, `pos: null`, `pin` holds `t=0` last-seen | Never fabricates across long gaps |
| 5 | `trackedObjects` with bad `size: [0, 1, 1]` or duplicate `id` | Throws `SAMPLES_INVALID` or `SUBJECT_INVALID` | Validates shape before visibility |
| 6 | Right-click in `Free` / `Orbit` / `Subject POV` or `CCTV` peel | Enables blue dotted/lined reconstruction world (`scanAnalysis: true`); right-click or `Esc` restores clean scan | Non-destructive visual inspection |
| 7 | Multiple subjects `[subject_a, subject_b]` observed | Distinct outer contour colors (`subject_a` Amber Gold `#f59e0b`, `subject_b` Cyan `#38bdf8`) on `Beta_Surface` only (`Beta_Joints` hidden); partial group visibility enables chromatic R/G offset | Matches Detroit reconstruction references |

## Edge cases that must be covered
- `size` extending past ceiling (`pos[1] + size[1] > shell.max[1]`): test point clamps cleanly inside `(min[1]..max[1])` rather than throwing `POINT_INVALID` on tall furniture near walls.
- `tMs < 0` or negative/NaN dimensions or non-monotonic frame timestamps -> fail with `SAMPLES_INVALID`.
- Empty `trackedObjects` -> returns `[]`.

## Explicitly out of scope
- Hallucinating object trajectories during CCTV occlusions (only last-seen crimson pins are shown when unseen).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
