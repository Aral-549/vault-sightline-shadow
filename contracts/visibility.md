# CON-VIS: visibility

## Purpose
Say whether one world point is seen by one camera, and which cameras see it.
The scene is a box shell plus box proxies (some oriented, some movable). It does not draw anything and does not judge people (see CON-OBS).
Tolerance: `EPS = 1e-9` from CON-CAM, everywhere below.

## Inputs
All names are CONTRACT names. Loaders (CON-RUN) rename the data files.
- `shell`: one box `{min:[x,y,z], max:[x,y,z]}`, min < max on every axis, all finite. Else `SHELL_INVALID` (fix 3, F12). Inside faces. The shell is a closed box: `doorOpening` in the data file is ignored (no hole in the wall).
- `proxies`: list of solid boxes, may be empty. Ids unique, and also unique against the ids of the occluders (a furniture id equal to an occluder id: `PROXY_INVALID`, fix 3 F15). A proxy that has both `min`/`max` and `localMin`/`pivot` is `PROXY_INVALID` (fix 3 F21). Two forms:
  - fixed: `{id, min, max}` (furniture in `room-shell.json`). min < max on every axis.
  - oriented (movable): `{id, pivot:[x,y,z], rotYDeg, localMin, localMax}`. localMin < localMax on every axis. A local point `(lx,ly,lz)` maps to world `pivot + (lx*cos(r) + lz*sin(r), ly, -lx*sin(r) + lz*cos(r))`. Positive `rotYDeg` turns local +x towards world -z. Rays are tested in the local frame.
- `camera`: as CON-CAM, plus `maxRange` (default 20 m, Euclidean distance from the camera, inclusive).
- `point`: `[x,y,z]` finite numbers.

## Join rule for movable occluders
The box shape and the motion come from two files. They are joined by `id`:
- `localMin`, `localMax` come from the shell occluder with that id.
- `pivot`, `interpolation`, `keyframes` come from the scenario occluder with that id. The shell keyframes (placeholders) are ignored when a scenario occluder with that id exists.
- Shell occluder with no scenario occluder: held at `rotYDeg = 0`, pivot from the shell. Its `pivot` must be 3 finite numbers, else `OCCLUDER_INVALID` (fix 3 F15). The pose always has `pos`.
- Scenario occluder with no shell occluder of that id: error `OCCLUDER_INVALID`.
- `interpolation` must be `"linear"`. Anything else: `OCCLUDER_INVALID`. Missing means linear.
- `keyframes`: at least 1, `t` strictly increasing, all finite. Else `OCCLUDER_INVALID`.
- `tMs` must be a finite integer, else `OCCLUDER_INVALID` (fix 3 F17). Engine time is whole milliseconds. `t = tMs / 1000` (seconds, float). `rotYDeg` and `pos` are interpolated linearly between the two keyframes around t, and held before the first and after the last. The oriented proxy uses `pos` as `pivot`. Comparison tolerance for `rotYDeg`: 1e-9.

## Rule
`pointState(camera, point)` returns `{state, blockerId}`. Tests run in this order; the first that applies decides.
1. `OUTSIDE_SHELL`: the point is not inside or on the shell (closed box, EPS).
2. `INSIDE`: the point is strictly inside a proxy (more than EPS inside on every axis). `blockerId` = that proxy (if several, the smallest id by code-point order). A point on a proxy surface is not inside. This test runs before the frame test, so a point inside furniture reports INSIDE even when it is also out of frame.
3. `OUT_OF_FRAME`: not in frame by CON-CAM, or farther than `maxRange`.
4. `BLOCKED`: the segment camera -> point enters the strict interior of a proxy before reaching the point. "Strict interior" is the same for rays and for the INSIDE test: the box shrunk by EPS on every side (more than EPS inside on every axis). A segment that stays within EPS of a face never blocks (fix 3 F5). `blockerId` = the proxy entered first (smallest t; tie within EPS: smallest id). Touching the point itself (t = 1), grazing an edge or corner, or lying in a face plane does not block.
5. `SEEN`.
`seenBy(point, cameras)` = camera ids with `SEEN`, sorted by code-point order of the id string (so "cam10" comes before "cam2").
Attribution rule used later (CON-OBS, CON-GAP): `BLOCKED` and `INSIDE` both count as blocked, with their `blockerId`. `OUTSIDE_SHELL` counts like `OUT_OF_FRAME`.
The shell never blocks, because camera and point are both inside a convex box.

## Error order
When several errors apply, report the first in this order:
1. shape errors: `SHELL_INVALID`, `CAMERA_INVALID`, `ROLL_UNSUPPORTED`, `CAMERA_DUPLICATE_ID`, `PROXY_INVALID`, `OCCLUDER_INVALID`, `POINT_INVALID`.
2. placement errors: `CAMERA_OUTSIDE_SHELL`, `CAMERA_INSIDE_OCCLUDER` (camera strictly inside a proxy; a camera on a face is allowed, as for points).
3. per-point states above.

## Test room
Room: shell min (0,0,0), max (4,2.5,3). Proxy `cab`: min (1.5,0,0.9), max (2.5,1.2,1.1).
Camera A: position (2,2,0), yaw 180, pitch 0, vFov 90, 1000 x 1000 (aspect 1). It looks along +Z. Right is -X.
Camera B: position (2,2,3), yaw 0, pitch -45, vFov 90, 1000 x 1000. Forward (0,-0.7071,-0.7071).

## Behaviour cases
| # | Camera | Point | Expected |
|---|---|---|---|
| 1 | A | (2,1,2) | SEEN. d=2, |yc|=1 <= 2. Segment passes above cab: at z=0.9 it has y=1.55 > 1.2. |
| 2 | A | (2,1,0) | OUT_OF_FRAME. d=0 < 0.05. |
| 3 | A | (0,1,2) | SEEN. xc=2, d=2: exactly on the edge counts as in (EPS). |
| 4 | A | (0,1,1.9) | OUT_OF_FRAME. xc=2 > d=1.9. |
| 5 | A | (2,0.5,2) | BLOCKED, blocker `cab`. The segment reaches y=1.2 at z=1.0667, inside the box z range 0.9..1.1. |
| 6 | A | (2,1.15,0.9) | SEEN. Point on the front face of cab. rel (0,-0.85,0.9), |yc|=0.85 <= d=0.9. The segment ends at t=1. |
| 7 | A | (2,1.0,1.1) | BLOCKED, blocker `cab`. rel (0,-1,1.1), in frame. The segment has y=1.182 at z=0.9 (below 1.2): it enters the front face. |
| 8 | A | (2,0.6,1.0) | INSIDE, blocker `cab`. It is also out of frame (|yc|=1.4 > d=1.0), but INSIDE is tested first. |
| 9 | A | (2,1,3.5) | OUTSIDE_SHELL. z=3.5 > 3. |
| 10 | B | (2,0.5,2) | SEEN. rel=(0,-1.5,-1), d=1.7678, yc=-0.3536. The segment stays at z >= 2, away from cab. |
| 11 | A and B | (2,0.5,2) | `seenBy` = ["B"]. |
| 12 | A and B | (2,1,0) | `seenBy` = ["B"]. A: out of frame (case 2). B: rel=(0,-1,-3), d=2.8284, yc=1.4142, in frame. The segment crosses z=1.1..0.9 at y=1.30..1.37, above cab. |

Oriented proxy cases. Same room and camera A. Proxy `leaf`: localMin (0,0,-0.03), localMax (0.55,2,0), pivot (2,0,1.5).
| # | rotYDeg | Point | Expected |
|---|---|---|---|
| 13 | 0 | (2.2,1,2.5) | BLOCKED, blocker `leaf`. World box x 2.00..2.55, z 1.47..1.50. The segment is at x 2.118..2.12 there. |
| 14 | 0 | (1.98,1,2.5) | SEEN. The segment is at x 1.988 there, left of the leaf. |
| 15 | 90 | (2.2,1,2.5) | SEEN. World box x 1.97..2.00, z 0.95..1.50. The segment has x >= 2.00 and only touches the plane x = 2.00 at the start. |
| 16 | 90 | (1.98,1,2.5) | BLOCKED, blocker `leaf`. Segment x = 1.99 at z 0.95..1.5, y 1.62..1.40. |
| 17 | 45 | (2.4,1,2) | BLOCKED, blocker `leaf`. Local x = 0.7071*(1.5-1.6t), local z = 0.7071*(2.4t-1.5). Inside local z in [-0.03,0] for t in 0.607..0.625, local x about 0.35..0.37, y about 1.39. |
| 18 | 45 | (1.6,1,2) | SEEN. Local z in [-0.03,0] only for t in 0.911..0.9375, where local x is negative (outside 0..0.55). |

Shared face and grazing cases. Add proxy `cab2`: min (2.5,0,0.9), max (3.0,1.2,1.1), touching `cab` at the plane x=2.5. Camera E: position (2.5,2,0), yaw 180, pitch 0, vFov 90, 1000 x 1000. Camera D: position (0.2,0.6,1.0), yaw -90, pitch 0, vFov 90, 1000 x 1000.
| # | Camera | Point | Expected |
|---|---|---|---|
| 19 | E | (2.5,0.5,2) | SEEN. The segment lies in the shared face plane x = 2.5: it is on the boundary of both boxes, inside neither. |
| 20 | D | (3.5,0.6,1.0) | BLOCKED, blocker `cab`. The segment runs along +X through the interior of `cab` (x 1.5..2.5) and then `cab2`. The first entered is `cab`. |
| 21 | A | (2,0.4,2.2) | SEEN. The segment touches only the top-back edge of `cab` at (2,1.2,1.1) (y = 2 - 0.7273 z) and stays above the top face before it. Zero-length overlap does not block. |

Range cases (camera A, point (2,1,2), Euclidean distance sqrt(5) = 2.2361):
| # | maxRange | Expected |
|---|---|---|
| 22 | 1.5 | OUT_OF_FRAME |
| 23 | sqrt(5) | SEEN (inclusive) |

Occluder pose cases. Scenario keyframes (t, rotYDeg) = (0,0), (4,100), (12,0), pos constant. Input is `tMs`.
| # | tMs | Expected rotYDeg |
|---|---|---|
| 24 | -1000 | 0 (held) |
| 25 | 0 | 0 |
| 26 | 2000 | 50 |
| 27 | 2500 | 62.5 |
| 28 | 4000 | 100 |
| 29 | 8000 | 50 |
| 30 | 12000 | 0 |
| 31 | 13000 | 0 (held) |

Join and error cases:
| # | Input | Expected |
|---|---|---|
| 32 | Shell door keyframes (0,0), (4,100). Scenario keyframes (0,0), (5,90). `tMs` 2500. | rotYDeg 45 (scenario wins: 90*2.5/5). |
| 33 | Shell has `leaf`, scenario has no occluders. | `leaf` held at rotYDeg 0, pivot from the shell. |
| 34 | Scenario occluder id `ghost`, no such shell occluder. | `OCCLUDER_INVALID` |
| 35 | Scenario `interpolation: "step"` | `OCCLUDER_INVALID` |
| 36 | Scenario keyframes t = 0, 5, 5 (not increasing) | `OCCLUDER_INVALID` |
| 37 | Scenario keyframes empty | `OCCLUDER_INVALID` |
| 38 | Two cameras with id "A" | `CAMERA_DUPLICATE_ID` |
| 39 | Proxy min (1,0,1), max (1,1,2) | `PROXY_INVALID` |
| 40 | Oriented proxy localMin (0,0,0), localMax (0.5,0,0) | `PROXY_INVALID` |
| 41 | Point (NaN,1,1) | `POINT_INVALID` |
| 42 | Camera (2,3,0) in the test room | `CAMERA_OUTSIDE_SHELL` |
| 43 | Camera (2,0.5,1.0) | `CAMERA_INSIDE_OCCLUDER` (strictly inside `cab`) |
| 44 | Camera (2,0.5,0.9), on the front face of `cab` | allowed, no error |
| 45 | Camera (2,3,0) with rollDeg 5 | `ROLL_UNSUPPORTED` (shape error first) |
| 46 | Camera (2,3,0) and point (NaN,1,1) | `POINT_INVALID` (shape error first) |
| 47 | No cameras | `seenBy` = [] |

## Cases added in fix 3 (see `reports/contract-fix-3.md`)
Same test room, proxy `cab`, `cab2` and camera A as above unless a row says otherwise. Numbers derived by hand and re-checked with `reports/derive-fix-3.py` (not the engine).

Strict interior, rays (F5):
| # | Input | Expected |
|---|---|---|
| 48 | Camera at (2.5 - 5e-10, 2, 0), yaw 180, pitch 0, vFov 90, 1000 x 1000. Point (2.5 - 4e-10, 0.5, 2). Proxies `cab`, `cab2`. | SEEN, blockerId null. The segment has x in 2.5 - 5e-10 .. 2.5 - 4e-10: at most 5e-10 inside `cab`, which is not more than EPS. It only touches the face. |
| 49 | Same, but camera x = 2.5 - 5e-9 and point x = 2.5 - 4e-9. | BLOCKED, blocker `cab`. The segment is 4e-9 to 5e-9 inside the x range (more than EPS) and reaches y = 1.2 at t = 0.5333 (z = 1.0667, inside 0.9..1.1). |

Occluder and proxy shape (F15, F17, F21):
| # | Input | Expected |
|---|---|---|
| 50 | Shell occluder `leaf` with no `pivot`, no scenario occluder. | `OCCLUDER_INVALID` |
| 51 | Fixed proxy `wardrobe_door` and shell occluder `wardrobe_door`. | `PROXY_INVALID` (id clash across the two lists) |
| 52 | `occluderPose(leaf, tMs = NaN)`. Also `Infinity`. | `OCCLUDER_INVALID` |
| 53 | Proxy with `min`, `max` and also `localMin`, `pivot`. | `PROXY_INVALID` |
| 54 | `occluderPose(leaf, tMs = 1000.5)` | `OCCLUDER_INVALID` (not an integer) |

Untested statements, now numbered (default range, order, ties, interpolation):
| # | Input | Expected |
|---|---|---|
| 55 | Room: shell (0,0,0)-(30,3,3), no proxies. Camera L: position (0.5,1.5,1.5), yaw -90, pitch 0, vFov 60, 1280 x 720, no `maxRange` given. Point (20.5,1.5,1.5). | SEEN. d = 20.0, the default `maxRange` 20 is inclusive. |
| 56 | Same room and camera. Point (20.6,1.5,1.5). | OUT_OF_FRAME. d = 20.1 > 20. |
| 57 | Test room. Cameras listed as "cam2", then "cam10", both with the lens, yaw and pitch of camera A at (2,2,0). Point (2,1,2). | `seenBy` = ["cam10","cam2"] (code-point order, not list order). |
| 58 | Test room. Two proxies listed `b` (the box of `cab`) then `a`: min (1.8,0,0.8), max (2.2,1.0,1.2). Camera A. Point (2,0.6,1.0), strictly inside both. | INSIDE, blockerId "a" (smallest id, not list order). |
| 59 | Scenario occluder `leaf` keyframes `{t:0, pos:[2,0,1.5], rotYDeg:0}`, `{t:4, pos:[3,0,1.5], rotYDeg:100}`. `tMs` 1000, then 5000. | 1000: pos (2.25,0,1.5), rotYDeg 25. 5000: pos (3,0,1.5), rotYDeg 100 (held). `pos` is interpolated like `rotYDeg`. |

Error order and shell (README order):
| # | Input | Expected |
|---|---|---|
| 60 | A proxy with min = max on x (PROXY_INVALID) and a scenario occluder `ghost` (OCCLUDER_INVALID). | `PROXY_INVALID` (listed first in shape errors) |
| 61 | Shell min (0,0,0), max (0,2.5,3) (zero width). | `SHELL_INVALID` |
| 62 | Shell max has a NaN. | `SHELL_INVALID` |
| 63 | Shell with min.x = 0, max.x = 0 and a camera at (2,3,0) (outside). | `SHELL_INVALID` (shape error before `CAMERA_OUTSIDE_SHELL`) |

## Edge cases
- Point exactly on a shell face or corner: inside, so it can be seen.
- A point equal to the camera position: d = 0, OUT_OF_FRAME.
- Zero cameras: `seenBy` = [].
- Errors are never turned into a state. "Not visible" always has one of the named states.

## Explicitly out of scope
- Depth maps, GPU shadow maps, video pixels (app only).
- Pixel density, DORI, image quality, glare, night.
- Soft shadows. The ray test is binary.
- Making a hole for the door opening.

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
