# CON-HUMAN: dummy movement and person-to-person sightline

## Purpose
Pure TypeScript engine module (`engine/humanSightline.ts`, no Three.js import) that handles:
1. Collision-safe floor walking for the user-controlled Probe Dummy inside the room shell and around floor-overlapping proxies (`stepDummyPos`).
2. CCTV visibility evaluation of the Probe Dummy using `CON-OBS` and `CON-VIS` (`probeDummyCctv`).
3. Person-to-person sightline evaluation (`evaluateHumanSightline`) between an observer (Probe Dummy or observed Subject) and a target (Probe Dummy or observed Subject), enforcing strict CCTV honesty gates so unobserved positions or body parts are never invented.

It does not render 3D meshes, shaders, or UI controls (handled by `app/`). Tolerance `EPS = 1e-9` from `CON-CAM` applies everywhere.

## Inputs
- `world`: `{ shell: Box, proxies: Proxy[] }` where `proxies` contains fixed furniture and posed oriented occluders at `tMs`.
- `cameras`: `Camera[]` (CONTRACT names: `vFovDeg`, `imageW`, `imageH`).
- `pos`: `Vec3` finite `[x, y, z]`.
- `deltaXZ`: `[dx, dz]`, 2 finite numbers.
- `radius`: finite number in `(0, 1.0]`, default `0.22` m.
- `observer`:
  - `{ kind: 'dummy', floorPos: Vec3, yawDeg: number, pitchDeg: number, vFovDeg?: number, imageW?: number, imageH?: number, maxRange?: number, eyePos?: Vec3 }`
  - OR `{ kind: 'subject', id: string, observed: boolean, headSeen: boolean, floorPos: Vec3, yawDeg: number, pitchDeg: number, vFovDeg?: number, imageW?: number, imageH?: number, maxRange?: number, eyePos?: Vec3 }`
  - Defaults: `eyePos = [floorPos[0], floorPos[1] + 1.60, floorPos[2]]`, `vFovDeg = 65`, `imageW = 1600`, `imageH = 900`, `maxRange = 20`.
- `target`:
  - `{ kind: 'dummy', floorPos: Vec3, handsWorld?: Vec3[], headWorld?: Vec3, torsoWorld?: Vec3 }`
  - OR `{ kind: 'subject', id: string, observed: boolean, headSeen: boolean, torsoSeen: boolean, handsSeen: boolean[], floorPos: Vec3, handsWorld: Vec3[], headWorld?: Vec3, torsoWorld?: Vec3 }`

## Outputs
- `stepDummyPos(world, pos, deltaXZ, radius)` -> `{ pos: Vec3, blocked: boolean, blockerId: string | null }`
- `probeDummyCctv(world, cameras, dummy)` -> `ObservedResult` (exact `CON-OBS` shape)
- `evaluateHumanSightline(world, observer, target)` ->
  ```ts
  {
    status: 'OK' | 'OBSERVER_NOT_OBSERVED' | 'TARGET_NOT_OBSERVED';
    canSeeAny: boolean;
    parts: {
      head: HumanPartState;
      torso: HumanPartState;
      hands: HumanPartState[];
    } | null;
  }
  ```
  where `HumanPartState` is `{ state: PointStateName | 'TARGET_PART_UNVERIFIED', blockerId: string | null }`.

## Rules

### 1. Dummy floor walking (`stepDummyPos`)
1. Validate `world.shell` (`SHELL_INVALID`), `world.proxies` (`PROXY_INVALID`), `pos` (`POINT_INVALID`), `deltaXZ` (2 finite numbers, else `POINT_INVALID`), and `radius` (`0 < radius <= 1.0`, finite, else `POINT_INVALID`).
2. Check walkable span: if `shell.max[0] - shell.min[0] < 2 * radius - EPS` or `shell.max[2] - shell.min[2] < 2 * radius - EPS`, throw `FLOOR_RECT_OUTSIDE_SHELL`.
3. `floorY = shell.min[1]`. Target `(x, z)` starts at `(pos[0] + deltaXZ[0], pos[2] + deltaXZ[1])`.
4. Clamp `(x, z)` to `[shell.min[0] + radius, shell.max[0] - radius]` and `[shell.min[2] + radius, shell.max[2] - radius]`. Track if shell clamped.
5. Filter `preparedProxies` (sorted by `id` in code-point order) to floor obstacles overlapping `[floorY + 0.05, floorY + 1.75]`:
   `pp.min[1] < floorY + 1.75 - EPS && pp.max[1] > floorY + 0.05 + EPS`.
6. Run 4 solver passes over those obstacles in sorted `id` order:
   - Transform `(x, floorY, z)` into the proxy's local XZ frame (`toLocal` from `CON-VIS`).
   - Expanded horizontal bounds: `[pp.min[0] - radius, pp.max[0] + radius]` and `[pp.min[2] - radius, pp.max[2] + radius]`.
   - If strictly inside (`> min + EPS` and `< max - EPS` on both X and Z), push out along the smallest penetration among `[dLeft, dRight, dBack, dFront]` (exact ties pick in order `-X, +X, -Z, +Z`), transform back to world XZ, and record the smallest `pp.id` that pushed.
7. Re-clamp `(x, z)` to `[shell.min[0] + radius, shell.max[0] - radius]` and `[shell.min[2] + radius, shell.max[2] - radius]`.
8. `blockerId`: smallest pushing proxy id if any proxy pushed; else `'SHELL'` if shell clamped; else `null`. `blocked = blockerId !== null`.

### 2. Dummy CCTV check (`probeDummyCctv`)
1. If `dummy.handsWorld` is omitted, derive `[leftHand, rightHand]` from `dummy.floorPos` and `dummy.yawDeg`:
   `right = [cos(yawRad), 0, -sin(yawRad)]`, `handY = dummy.floorPos[1] + 0.90`,
   `leftHand = floorPos - 0.22 * right` at `handY`, `rightHand = floorPos + 0.22 * right` at `handY`.
2. Delegates directly to `CON-OBS` `observe` on `{ floorPos, handsWorld, headWorld, torsoWorld }`.

### 3. Person-to-person sightline (`evaluateHumanSightline`)
1. Validate `world.shell`, `world.proxies`, `observer` (`SUBJECT_INVALID` if bad id/flags/vectors; `CAMERA_INVALID` if bad yaw/pitch/vFov/dimensions/maxRange), and `target` (`SUBJECT_INVALID` if bad id/flags/vectors/handsWorld).
2. Honesty gate (observer): if `observer.kind === 'subject'` and (`!observer.observed || !observer.headSeen`), return `{ status: 'OBSERVER_NOT_OBSERVED', canSeeAny: false, parts: null }`.
3. Honesty gate (target): if `target.kind === 'subject'` and `!target.observed`, return `{ status: 'TARGET_NOT_OBSERVED', canSeeAny: false, parts: null }`.
4. Build virtual eye camera at `eyePos` (`rollDeg = 0`) and run `checkPlacement([eyeCam], world.shell, pps)` (`CAMERA_OUTSIDE_SHELL`, `CAMERA_INSIDE_OCCLUDER`).
5. Compute target body points via `subjectPoints` (`CON-OBS`: `head = floorPos + 1.60`, `torso = floorPos + 1.20`, unless explicit `headWorld`/`torsoWorld`).
6. For each part (`head`, `torso`, each hand `i`):
   - If `target.kind === 'subject'` and that part's CCTV flag (`headSeen`, `torsoSeen`, `handsSeen[i]`) is `false`, result is `{ state: 'TARGET_PART_UNVERIFIED', blockerId: null }`.
   - Else run `pointStatePrepared(eyeCam, pt, world.shell, pps)`.
7. `canSeeAny` is `true` iff `head`, `torso`, or any hand has `state === 'SEEN'`.

## Error order
1. Shape errors: `SHELL_INVALID`, `CAMERA_INVALID`, `ROLL_UNSUPPORTED`, `CAMERA_DUPLICATE_ID`, `PROXY_INVALID`, `POINT_INVALID`, `SUBJECT_INVALID`.
2. Placement errors: `FLOOR_RECT_OUTSIDE_SHELL`, `CAMERA_OUTSIDE_SHELL`, `CAMERA_INSIDE_OCCLUDER`.

## Behavior cases (input -> expected output)
Test room: `shell min (0,0,0), max (4,2.5,3)`. Fixed proxy `cab`: `min (1.5, 0, 0.9), max (2.5, 1.2, 1.1)`. Oriented proxy `leaf`: `localMin (0,0,-0.03), localMax (0.55,2,0), pivot (2,0,1.5), rotYDeg 90` (world x `1.97..2.00`, z `0.95..1.50`).

| # | Call / Input | Expected output | Notes |
|---|---|---|---|
| 1 | `stepDummyPos(room+cab, [1.0,0,0.5], [0.3,0.2], 0.2)` | `{ pos: [1.3,0,0.7], blocked: false, blockerId: null }` | Stops flush on expanded boundary, no overlap |
| 2 | `stepDummyPos(room+cab, [0.5,0,0.5], [-1.0,0], 0.2)` | `{ pos: [0.2,0,0.5], blocked: true, blockerId: 'SHELL' }` | Clamped to left wall + radius |
| 3 | `stepDummyPos(room+cab, [1.2,0,1.0], [0.2,0], 0.2)` | `{ pos: [1.3,0,1.0], blocked: true, blockerId: 'cab' }` | `dLeft = 0.1` smallest penetration |
| 4 | `stepDummyPos(room+leaf, [1.9,0,1.2], [0,0], 0.2)` | `{ pos: [1.77,0,1.2], blocked: true, blockerId: 'leaf' }` | Oriented door push along local -Z = world -X |
| 5 | `stepDummyPos` with shelf `min (1.5,1.8,0.9), max (2.5,2.2,1.1)`, `pos [1.8,0,1.0]`, `delta [0,0]`, `r=0.2` | `{ pos: [1.8,0,1.0], blocked: false, blockerId: null }` | Overhead shelf >= 1.75 m ignored |
| 6 | `stepDummyPos` with `shell max [0.3, 2.5, 3]`, `r=0.2` | throws `FLOOR_RECT_OUTSIDE_SHELL` | `0.3 < 2 * 0.2` |
| 7 | `evaluateHumanSightline(room+cab, dummy at [2,0,0.2] yaw 180 pitch 0, dummy at [2,0,1.8] with hand [2,0.7,1.8])` | `status: 'OK'`, `head: SEEN`, `torso: SEEN`, `hands: [BLOCKED ('cab')]`, `canSeeAny: true` | `eye=(2,1.6,0.2)` (`vFov=65`, `tan=0.6371`): head `(2,1.6,1.8)` above `cab`; torso `(2,1.2,1.8)` crosses `z=1.1` (`t=0.5625`) at `y=1.375 > 1.2` (`SEEN`); hand `(2,0.7,1.8)` is in frame (`|yc|=0.9 <= 1.019`) and crosses `z=1.1` at `y=1.09375 < 1.2` (`BLOCKED`) |
| 8 | `evaluateHumanSightline(room+cab, subject A observed:false headSeen:true, dummy)` | `{ status: 'OBSERVER_NOT_OBSERVED', canSeeAny: false, parts: null }` | Honesty gate blocks unobserved observer |
| 9 | `evaluateHumanSightline(room+cab, subject A observed:true headSeen:false, dummy)` | `{ status: 'OBSERVER_NOT_OBSERVED', canSeeAny: false, parts: null }` | Honesty gate requires observer head seen |
| 10 | `evaluateHumanSightline(room+cab, dummy, subject B observed:false ...)` | `{ status: 'TARGET_NOT_OBSERVED', canSeeAny: false, parts: null }` | Honesty gate blocks unobserved target |
| 11 | `evaluateHumanSightline(room+cab, dummy at [2,0,0.2] yaw 180, subject B observed:true headSeen:true torsoSeen:true handsSeen:[false,false] at [2,0,1.8])` | `status: 'OK'`, `head: SEEN`, `torso: SEEN`, `hands: [TARGET_PART_UNVERIFIED, TARGET_PART_UNVERIFIED]` | Unobserved target hands never tested |
| 12 | `evaluateHumanSightline(room+cab, dummy at [2,0,0.2] yaw 0 pitch 0, dummy at [2,0,1.8])` | `status: 'OK'`, `canSeeAny: false`, all parts `OUT_OF_FRAME` | Facing -Z away from target at +Z |

## Edge cases that must be covered
- `pos` or `deltaXZ` with `NaN`, `Infinity`, wrong length, or `null` -> `POINT_INVALID`
- `radius <= 0` or `radius > 1.0` -> `POINT_INVALID`
- Dummy squeezed between two adjacent proxies and/or a wall -> stays inside shell without NaN
- `observer.eyePos` outside shell or strictly inside a proxy -> `CAMERA_OUTSIDE_SHELL` / `CAMERA_INSIDE_OCCLUDER`
- `target.handsWorld` empty or > 2 items -> `SUBJECT_INVALID`

## Explicitly out of scope
- Detroit shader rendering, Three.js mesh clipping, pointer-lock controls, and HUD styling (covered in `CON-UX` / `app/`).
- Extracting 3D human poses from raw MP4 video (offline Python pipeline).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
