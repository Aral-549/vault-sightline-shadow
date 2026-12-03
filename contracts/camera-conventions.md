# CON-CAM: camera conventions

## Purpose
Fix axes, yaw sign, pitch sign, the pixel projection and the one numeric tolerance, so the engine, the scene and the tests agree.
It does not cover lens distortion (no k1 in the demo).

## Inputs
- World: right-handed, Y up, metres. Floor is y = 0.
- Camera: `id`, `position [x,y,z]`, `yawDeg`, `pitchDeg`, `rollDeg`, `vFovDeg`, `imageW`, `imageH`.
  - `vFovDeg` in (0, 180). `imageW`, `imageH` integers > 0. `pitchDeg` in [-90, 90]. All numbers finite.
  - `aspect = imageW / imageH`.
- These are the CONTRACT names. The data files use other names; the loaders rename them (see CON-RUN, "Loaders").

## Tolerance (one rule for the whole contract set)
`EPS = 1e-9`. Every boundary test in every contract uses it, in metres (or degrees where an angle is compared):
- "a <= b" is evaluated as `a <= b + EPS`. "Edge counts as in", "touching does not block", "hole edge counts as inside" all use this.
- "a < b strictly" is evaluated as `a < b - EPS`. "Strictly inside a box" means inside by more than EPS on every axis.
Reason: `tan(45 deg)` in doubles is 0.9999999999999999, so an exact `<=` at a frame edge fails by one bit.
Golden-test comparisons of computed numbers: equal to the digits shown (pixels 0.01, metres 0.0001, degrees 0.0001), unless a case says exact.

## Conventions
- Yaw 0, pitch 0 looks along -Z.
- Positive yaw turns counter-clockwise seen from above (+Y). Yaw 90 looks along -X. Yaw 180 looks along +Z. Yaw -90 looks along +X.
- Yaw is normalised to (-180, 180]: 270 is -90, -180 is 180.
- Positive pitch looks up.
- forward = (-sin(yaw)*cos(pitch), sin(pitch), -cos(yaw)*cos(pitch))
- right = (cos(yaw), 0, -sin(yaw))
- up = (sin(yaw)*sin(pitch), cos(pitch), cos(yaw)*sin(pitch))
- Projection of world point P: rel = P - position; d = rel.forward; xc = rel.right; yc = rel.up.
  - focal px `f = (imageH/2) / tan(vFov/2)`
  - `u = imageW/2 + f*xc/d`, `v = imageH/2 - f*yc/d`. Pixel origin is top-left, v grows downward.
  - In frame when `d >= 0.05` and `|xc| <= d*aspect*tan(vFov/2)` and `|yc| <= d*tan(vFov/2)` (all with EPS). Edges count as in.

## Behaviour cases
Image 1280 x 720, vFov 60, so f = 623.538.

| # | Camera (pos, yaw, pitch) | Point | Expected |
|---|---|---|---|
| 1 | (4,2,0), 0, -30 | (4,0,-3.4641) | d=4.000, pixel (640.00, 360.00). On the axis, so the centre. |
| 2 | (4,2,0), 0, -30 | (5,0,-3.4641) | d=4.000, xc=1, yc=0, pixel (795.88, 360.00) |
| 3 | (0,1.5,0), -90, 0 | (5,2.5,1) | right=(0,0,1), d=5, pixel (764.71, 235.29) |
| 4 | (0,1.5,0), -90, 0 | (5,1.5,-1) | pixel (515.29, 360.00). Left of centre: yaw sign check. |
| 5 | (0,1.5,0), 90, 0 | (-5,1.5,0) | forward=(-1,0,0), pixel (640.00, 360.00) |
| 6 | (0,1.5,0), 180, 0 | (0,1.5,5) | forward=(0,0,1), right=(-1,0,0), pixel (640.00, 360.00) |
| 7 | (0,1.5,0), 0, 30 | (0,4.0,-5) | forward=(0,0.5,-0.8660), up=(0,0.8660,0.5). rel=(0,2.5,-5): d=5.5801, yc=-0.3349, pixel (640.00, 397.43). Pitch sign check. |
| 8 | (0,1.5,0), 90, 30 | (-5,4,-1) | forward=(-0.8660,0.5,0), right=(0,0,-1), up=(0.5,0.8660,0). rel=(-5,2.5,-1): d=5.5801, xc=+1, yc=-0.3349, pixel (751.74, 397.43). Yaw and pitch together. |

Case 1 is the named-point case: "the camera must see CAB_FLOOR_TARGET at the image centre".

Frame-edge cases, camera (0,0,0), yaw 0, pitch 0, vFov 90, 1000 x 1000 (aspect 1; tan 45 in doubles is 0.9999999999999999):
| # | Point | Expected |
|---|---|---|
| 9 | (2,0,-2) | in frame (|xc| = d = 2, on the edge; EPS makes this exact-safe) |
| 10 | (2.0000001,0,-2) | not in frame (1e-7 over the edge, more than EPS) |
| 11 | (0,0,-0.05) | in frame (d = 0.05 exactly) |
| 12 | (0,0,-0.0499) | not in frame (d < 0.05) |
| 13 | (0,0,1) | not in frame (behind: d = -1) |

Error cases:
| # | Input | Expected |
|---|---|---|
| 14 | rollDeg = 5 | `ROLL_UNSUPPORTED` |
| 15 | vFovDeg = 0, or 180, or -10 | `CAMERA_INVALID` |
| 16 | imageW = 0 | `CAMERA_INVALID` |
| 17 | pitchDeg = -91 | `CAMERA_INVALID` |
| 18 | pitchDeg = -90 | valid. Looks straight down. Yaw still defines `right`. |
| 19 | yawDeg = NaN, or position has NaN | `CAMERA_INVALID` |
| 20 | yawDeg = 270 | same as -90 (normalised) |
| 21 | yawDeg = -180 | same as 180 |
| 22 | rollDeg = 5 and vFovDeg = 0 | `CAMERA_INVALID` first (see error order in README) |

## Edge cases
- Point with d < 0.05 (behind or on the lens plane): not in frame, no pixel returned.
- A scenario that stores yaw with the other sign shows up as case 4 failing.
- Camera field names in data files: see CON-RUN "Loaders". Positive wardrobe `rotYDeg` turns a leaf from +x towards -z. That is the same yaw sense (rotation about +Y).

## Explicitly out of scope
- Lens distortion, roll, rolling shutter.
- Depth maps or shadow maps (the engine uses CPU rays, see CON-VIS).
- Video texture mapping (app only).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
