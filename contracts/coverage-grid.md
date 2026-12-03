# CON-COV: coverage grid

## Purpose
For a room and a set of cameras, say how much of the floor and the hand-height plane is seen, and how much is seen by no camera.
It is the number behind the planner (mode 5). It does not move cameras or draw (app).
Tolerance `EPS = 1e-9` from CON-CAM.

## Inputs
- `shell`, `proxies`, `cameras`: as CON-VIS (proxies placed for the instant asked; `cameras` may be empty).
- `floorRect`: `{minX, maxX, minZ, maxZ}`, minX < maxX, minZ < maxZ, inside the shell. It comes from `walkableFloor.outer` in `room-shell.json`: four corners of an axis-aligned rectangle. Any other polygon: error `FLOOR_NOT_RECT`. Exactly 4 points, taken in boundary order (either winding), and every one of the 4 edges, the closing edge included, is parallel to an axis and longer than EPS (fix 3 F11). A self-crossing order such as `[[0,0],[1,1],[1,0],[0,1]]` has diagonal edges: `FLOOR_NOT_RECT`. A rectangle not inside the shell: `FLOOR_RECT_OUTSIDE_SHELL`.
- `holes`: list of `[xmin, zmin, xmax, zmax]`, may be empty (the `holesRectXZ` of `walkableFloor`). `holes` not a list, or an entry that is not 4 finite numbers with `xmin <= xmax` and `zmin <= zmax`: error `HOLE_INVALID` (fix 3 F4). `xmin = xmax` is allowed (a hole of zero width; edges count as inside).
- Heights: `y = 0.05` (floor) and `y = 1.05` (hand height). Fixed constants. Both must lie inside the shell y range (EPS, edges count as inside). Else error `HEIGHT_OUTSIDE_SHELL`, whatever the cameras (fix 3 F9). The engine never reports such a room as "100 % blind".
- Cell size: 0.25 m.

## Rule
- Grid points are cell centres: `x = minX + 0.125 + 0.25*i`, kept while `x <= maxX` (EPS); same for z. Same x,z at both heights. `gridPoints` = count of these per height.
- A point inside a hole (edges included, EPS) is not walkable: counted in `excludedHole`.
- A point strictly inside a proxy (`INSIDE` in CON-VIS) is solid: counted in `excludedSolid`. A point in both a hole and a proxy counts as `excludedHole` once.
- A point is seen when `seenBy` (CON-VIS) is not empty.
- Per height: `total = gridPoints - excludedHole - excludedSolid`. `seen` = points seen. `visiblePct = 100*seen/total`. `mutualBlindPct = 100 - visiblePct`. `mutualBlindAreaM2 = (total - seen) * 0.0625`. "Mutual blind" means seen by no camera at all. These are always computed with `total > 0`.
- `GRID_EMPTY` if either height has `total = 0`. No partial result.
- Rounding: computed at full precision, then rounded half up: percent to 1 decimal (`floor(v*10 + 0.5)/10`), area to 2 decimals (`floor(v*100 + 0.5)/100`). A result of -0 is written as 0.
- The result is the same on every call for the same input (no random, no time).
- A camera outside the shell raises `CAMERA_OUTSIDE_SHELL` on every call. The engine never clamps or drops the camera. The app shows the error while the camera is dragged outside.

## Test room
Shell (0,0,0)-(2,2.5,1). `floorRect` 0..2 by 0..1: 8 x 4 = 32 points per height. Each point stands for 0.0625 m^2.
Proxy `screen`: min (1.0,0,0) max (1.1,1.5,1.0), a thin wall across the room at x 1.0..1.1.
Camera A: position (0.5,2,0.5), looks straight down (pitch -90, yaw 0), vFov 120, 1000 x 1000. All 32 points at both heights are in frame.
Camera B: position (1.5,2,0.5), same orientation and lens.
Column x centres: 0.125, 0.375, 0.625, 0.875, 1.125, 1.375, 1.625, 1.875. Each column has 4 points (z = 0.125, 0.375, 0.625, 0.875).

Hand-height columns (y = 1.05), by hand:
| Column x | A | B |
|---|---|---|
| 0.125 | seen | seen (the ray passes over the top, y 1.72 at the screen) |
| 0.375 | seen | seen (y 1.66 at x = 1.1, 1.578 at x = 1.0) |
| 0.625 | seen | blocked (crosses y = 1.5 at x = 1.0395, inside the screen) |
| 0.875 | seen | blocked (y 1.392 at x = 1.1) |
| 1.125 | blocked | seen |
| 1.375 | blocked | seen |
| 1.625 | blocked (crosses y = 1.5 at x = 1.092, inside the screen) | seen |
| 1.875 | seen (crosses y = 1.5 at x = 1.2237, past the screen) | seen |
Floor (y = 0.05): A sees columns 0.125..0.875 (16 points); B sees columns 1.125..1.875 (16 points). Every ray to the far side enters the screen's side face below 1.5 m.

## Behaviour cases
| # | Cameras | Expected |
|---|---|---|
| 1 | none | floor: total 32, seen 0, visiblePct 0.0, mutualBlindPct 100.0, area 2.00. Hand: the same. |
| 2 | A | Floor: seen 16, visiblePct 50.0, mutualBlindPct 50.0, area 1.00. Hand: seen 20, visiblePct 62.5, mutualBlindPct 37.5, area 0.75. |
| 3 | B | Floor: seen 16, visiblePct 50.0, mutualBlindPct 50.0, area 1.00. Hand: seen 24, visiblePct 75.0, mutualBlindPct 25.0, area 0.50. |
| 4 | A and B | Floor: seen 32, visiblePct 100.0, mutualBlindPct 0.0, area 0.00. Hand: seen 32, visiblePct 100.0, mutualBlindPct 0.0, area 0.00. |
| 5 | A twice (same position, ids "A" and "A2") | the same as case 2. |

Solid points and holes. Shell (0,0,0)-(1,2.5,1), `floorRect` 0..1 by 0..1 (16 points per height), no cameras:
| # | Setup | Expected |
|---|---|---|
| 6 | proxy `box` min (0,0,0) max (0.5,1.2,0.5) | 4 points inside `box` at both heights (centres x,z in {0.125, 0.375}). excludedSolid 4 each, total 12, seen 0, mutualBlindPct 100.0, area 0.75. |
| 7 | proxy `box` with max y = 1.0 | floor: excludedSolid 4, total 12. Hand height 1.05 is above the box: excludedSolid 0, total 16, area 1.00. |
| 8 | holes [[0,0,0.5,0.5]] | the same 4 points: excludedHole 4, total 12, area 0.75 at both heights. |
| 9 | holes [[0,0,0.375,0.375]] | edge counts as inside: centres (0.125,0.125), (0.125,0.375), (0.375,0.125), (0.375,0.375) are all <= 0.375: excludedHole 4, total 12. |
| 10 | holes [[0.4,0.4,0.6,0.6]] | no centre inside (centres are 0.375 and 0.625): excludedHole 0, total 16. |
| 11 | hole [[0,0,0.5,0.5]] and proxy `box` (0,0,0)-(0.5,1.2,0.5) | the 4 points count as excludedHole 4, excludedSolid 0 (once). total 12. |

Grid size:
| # | floorRect | Expected |
|---|---|---|
| 12 | 0..1.1 by 0..0.6 (shell large enough) | x centres 0.125, 0.375, 0.625, 0.875 (1.125 > 1.1 is dropped): 4. z centres 0.125, 0.375 (0.625 > 0.6 dropped): 2. total 8 per height. Area is counted per point (0.0625), not from the rectangle. |
| 13 | 0..0.2 by 0..1 | x centre 0.125 only: 1 x 4 = 4 points. |

Errors:
| # | Input | Expected |
|---|---|---|
| 14 | floorRect 0..0.1 by 0..1 (no x centre) | `GRID_EMPTY` |
| 15 | shell (0,0,0)-(1,2.5,1), proxy min (0,0,0) max (1,1.0,1) | floor: every point inside the proxy, total 0. Hand: total 16. Result `GRID_EMPTY` (either height). |
| 16 | `walkableFloor.outer` is a triangle | `FLOOR_NOT_RECT` |
| 17 | floorRect 0..2 by 0..2 in shell (0,0,0)-(1,2.5,1) | `FLOOR_RECT_OUTSIDE_SHELL` |
| 18 | camera at (0.5,3,0.5) in the test room | `CAMERA_OUTSIDE_SHELL` (not 0 %) |
| 19 | camera strictly inside `screen` | `CAMERA_INSIDE_OCCLUDER` |
| 20 | all points in holes | `GRID_EMPTY` |
| 21 | Rounding: total 3, seen 1 (cells in a 3-point setup) | visiblePct 33.3, mutualBlindPct 66.7, area (3-1)*0.0625 = 0.13 (0.125 rounds half up to 0.13). |
| 22 | Moving a camera by 0 and calling again | identical output (determinism). |

Case 21 tests the pure summary step `summarise(seen, total)` directly (no geometry), so the rounding rule is tested alone.

`summarise(seen, total)` input check (fix 3 F10): `total` must be an integer >= 0 and `seen` an integer in 0..total. Else error `SUMMARY_INVALID`. `total` = 0 stays `GRID_EMPTY`, checked first. The check never turns a bad input into a percentage.

Error order for this contract (README order): shape errors (`SHELL_INVALID`, `CAMERA_INVALID`, `ROLL_UNSUPPORTED`, `CAMERA_DUPLICATE_ID`, `PROXY_INVALID`, `FLOOR_NOT_RECT`, `HOLE_INVALID`), then placement errors (`CAMERA_OUTSIDE_SHELL`, `CAMERA_INSIDE_OCCLUDER`, `FLOOR_RECT_OUTSIDE_SHELL`, `HEIGHT_OUTSIDE_SHELL`), then result errors (`GRID_EMPTY`).

## Cases added in fix 3 (see `reports/contract-fix-3.md`)
Numbers by hand (grid centres 0.125, 0.375, 0.625, 0.875 on a 1 x 1 floor) and `reports/derive-fix-3.py`. Room "small": shell (0,0,0)-(1,2.5,1), `floorRect` 0..1 by 0..1, 16 points per height, no cameras, unless said.

Bad holes (F4):
| # | Input | Expected |
|---|---|---|
| 23 | Room small, `holes` [[0,0,NaN,0.5]] | `HOLE_INVALID` (not `excludedHole` 0 with total 16) |
| 24 | Room small, `holes` [[0.5,0.5,0,0]] (min above max) | `HOLE_INVALID` |
| 25 | Room small, `holes` [[0,0,0.5]] (3 numbers) | `HOLE_INVALID` |
| 26 | Room small, `holes` = "x" (not a list) | `HOLE_INVALID` (not a bare TypeError) |

Heights (F9):
| # | Input | Expected |
|---|---|---|
| 27 | Shell (0,0,0)-(1,1.0,1), `floorRect` 0..1 by 0..1, one camera at (0.5,0.9,0.5), pitch -90, yaw 0, vFov 120, 1000 x 1000. | `HEIGHT_OUTSIDE_SHELL` (hand plane 1.05 > 1.0). Not "mutualBlindPct 100". |
| 28 | Shell (0,0.1,0)-(1,2.5,1), no cameras. | `HEIGHT_OUTSIDE_SHELL` (floor plane 0.05 < 0.1) |
| 29 | Shell (0,0,0)-(1,1.05,1), no cameras. | No error (1.05 is on the shell top, EPS). Both heights: total 16, seen 0, mutualBlindPct 100.0, area 1.00. |

`summarise` input check (F10):
| # | Input | Expected |
|---|---|---|
| 30 | `summarise(5,3)` | `SUMMARY_INVALID` (not 166.7 %) |
| 31 | `summarise(1.5,3)` | `SUMMARY_INVALID` |
| 32 | `summarise(-1,3)` | `SUMMARY_INVALID` |
| 33 | `summarise(NaN,3)` | `SUMMARY_INVALID` |
| 34 | `summarise(3,3)` | visiblePct 100.0, mutualBlindPct 0.0, area 0.00 (the upper edge is valid) |
| 35 | `summarise(0,3)` | visiblePct 0.0, mutualBlindPct 100.0, area 0.19 (3 x 0.0625 = 0.1875 rounds half up) |

Floor outline (F11):
| # | Input | Expected |
|---|---|---|
| 36 | `walkableFloor.outer` = [[0,0],[1,1],[1,0],[0,1]] (a bowtie on the 4 corners of a square) | `FLOOR_NOT_RECT` |
| 37 | Test room (2 x 1), `outer` = [[0,0],[0,1],[2,1],[2,0]] (the other winding) | No error. Same result as case 1 (no cameras): 32 points per height. |

Zero-width hole and untested statements:
| # | Input | Expected |
|---|---|---|
| 38 | Room small, `holes` [[0.125,0.125,0.125,0.125]] | `excludedHole` 1 at both heights (the centre (0.125,0.125) is on the hole, edges count), total 15, seen 0, mutualBlindPct 100.0, area 0.94 (0.9375 rounds half up). |
| 39 | Test room, camera at (0.5,3,0.5). Call twice. | `CAMERA_OUTSIDE_SHELL` on both calls. The camera object still has position (0.5,3,0.5) after each call (never clamped, never moved). No result is returned. |

Error order (README order, F6):
| # | Input | Expected |
|---|---|---|
| 40 | Test room, `outer` a triangle, camera at (0.5,3,0.5). | `FLOOR_NOT_RECT` (shape before placement) |
| 41 | Room small, `holes` [[0,0,NaN,0.5]], camera at (0.5,3,0.5). | `HOLE_INVALID` (shape before placement) |
| 42 | Room small, `floorRect` 0..2 by 0..2, camera at (0.5,3,0.5). | `CAMERA_OUTSIDE_SHELL` (listed before `FLOOR_RECT_OUTSIDE_SHELL`) |
| 43 | Shell (0,0,0)-(1,1.0,1), `floorRect` 0..2 by 0..2, no cameras. | `FLOOR_RECT_OUTSIDE_SHELL` (listed before `HEIGHT_OUTSIDE_SHELL`) |
| 44 | Shell (0,0,0)-(1,1.0,1), `floorRect` 0..0.1 by 0..1 (no x centre), no cameras. | `HEIGHT_OUTSIDE_SHELL` (placement before `GRID_EMPTY`) |

## Edge cases
- A camera that sees nothing is not an error: 0 %.
- A proxy that moves (door swing) is passed in already placed. The grid does not know about time.
- The numbers in the scene README (feet 100 %, hands 92.8 %, 670 cells) use a 5 cm grid and the real scan. They are NOT an oracle for this contract. Do not copy them into golden tests.

## Explicitly out of scope
- Dragging, sliders, the 15 Hz throttle (app). The engine is a pure function.
- The 20 percent scale note (UI).
- Pixel density, DORI, Honesty Score (parked).
- Non-rectangular rooms.

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
