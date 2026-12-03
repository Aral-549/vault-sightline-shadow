# CON-OBS: observed rule

## Purpose
One rule decides if a person counts as observed at one instant. The mannequin and the pin use it.
It also builds, per camera, the one-line summaries (`handsPerCamera`, `subjectPerCamera`) that the gap detector (CON-GAP) uses for attribution.
It does not decide visibility of a point (CON-VIS) or events over time (CON-GAP).

## Inputs
- `subject`: one frame of `scenario.json` -> `subjects[].frames[]` (spec.md section 5 shape): `{floorPos:[x,y,z], handsWorld:[[x,y,z],...]}`. `handsWorld` has 1 or 2 points. In the data it is always 2, in the order given by `handsOrder` (left, right). Other frame fields (`t`, `headingDeg`, `headYawDeg`, `headPitchDeg`) are ignored here. `floorPos[1]` is 0 in the data; if it is not 0, it is used as given.
- Head and torso points are derived: `head = floorPos + (0, 1.60, 0)`, `torso = floorPos + (0, 1.20, 0)`. The frame may give `headWorld` / `torsoWorld` to override. Constants. shortcut: upright body only, no posture; upgrade if a scenario has crouching or sitting people.
- Point order for ties: head, torso, left hand, right hand.
- `cameras`, `proxies`: as CON-VIS. `pointState` from CON-VIS is used for each point and camera.

## Rule: groups
- `groupSeen(group)` = at least one point of the group is `SEEN` by at least one camera.
- `groupsSeen` = count of groups (head, torso, hands) with `groupSeen` true. Range 0..3.
- `observed` = `groupsSeen >= 2`.
- Output: `{observed, groupsSeen, head, torso, hands, handsSeen, handsPerCamera, subjectPerCamera}`. `handsSeen` is one boolean per entry of `handsWorld`, in the same order (left, right): true when that hand is `SEEN` by at least one camera (fix 3 F3). `hands.seen` is true when any entry of `handsSeen` is true. Each group is `{seen, cameras}`; `cameras` = sorted (code-point order) camera ids that see any point of the group.
- Rendering consequence: observed -> draw the mannequin; draw only the parts that are seen: an unseen group is not drawn, and an unseen hand is not drawn (use `handsSeen`, fix 3 F3). Not observed -> no mannequin, draw the pin.

## Rule: per-camera summary
For one camera and a set of points (the hands, or all four subject points), the summary entry is `{camId, state, distance, blockerId}`:
- `state` = `SEEN` if any point is `SEEN` by that camera.
- Else `BLOCKED` or `INSIDE` if any point is `BLOCKED` or `INSIDE`. The point used is the one nearer to the camera (Euclidean). Tie (equal within EPS): the first in the point order above (left hand before right hand). `state` and `blockerId` are those of that point.
- Else `OUT_OF_FRAME` (this includes `OUTSIDE_SHELL`). `blockerId` is null.
- `distance` = Euclidean distance from the camera to the mean of the points of the set (hands: mean of the hands; subject: mean of head, torso and hands).
- `handsPerCamera` uses the hands. `subjectPerCamera` uses head, torso and hands. One entry per camera, in camera-id order.

## Pin position (honesty)
A pin is drawn where the person was last observed, never at the unseen true position.
`pinPos` for a frame that is not observed = `floorPos` of the most recent earlier frame of the same series with `observed` true. If there is none: `pinPos = null`, and the UI says "position unknown". The series is one presence span (CON-RUN). `pinPositions(series)` checks its input first (fix 3 F8): `series` must be a list, every item needs `observed` as a boolean (a string "false" is invalid) and `floorPos` as 3 finite numbers; else `SUBJECT_INVALID`. The pin is never placed at the `floorPos` of an unobserved frame.

## Test room
Same room, proxy and camera A as CON-VIS (A only, unless said). Subject S: floorPos (2,0,2), so head (2,1.60,2), torso (2,1.20,2). `handsWorld` [(1.9,0.5,2),(2.1,0.5,2)].

## Behaviour cases
| # | Seen flags (head, torso, hands) | Expected |
|---|---|---|
| 1 | T, T, T | observed true, groupsSeen 3 |
| 2 | T, T, F | observed true, groupsSeen 2. Mannequin without hands. |
| 3 | F, T, T | observed true, groupsSeen 2 |
| 4 | T, F, T | observed true, groupsSeen 2 |
| 5 | T, F, F | observed false, groupsSeen 1. Pin. |
| 6 | F, F, T | observed false, groupsSeen 1. Pin. |
| 7 | F, F, F | observed false, groupsSeen 0. Pin. |
| 8 | hands: left seen, right not | hands group seen (one point is enough) |
| 9 | Geometry, S with camera A | head (2,1.60,2): ray from (2,2,0) has y=1.82..1.78 at z 0.9..1.1, above 1.2: seen. Torso (2,1.2,2): y=1.64..1.56 there: seen. Hands: both BLOCKED by `cab`. Result: observed true, groupsSeen 2, hands `{seen:false, cameras:[]}`. |
| 10 | Same as 9, add camera B | hands (1.9,0.5,2) and (2.1,0.5,2) are SEEN by B (CON-VIS case 10 with x +-0.1). groupsSeen 3, hands cameras ["B"], head cameras ["A","B"]. |

Per-camera summary cases (hands set). For cases 11 to 14 the per-point `CON-VIS` results are supplied directly (no geometry): the function under test takes camera A at (2,2,0) and a list of `{pos, state, blockerId}` for the hands. Positions are offsets from the camera (rel), so distances are exact. Distance is from the camera to the mean of the two positions.
| # | Left hand | Right hand | Distance to mean | Expected entry |
|---|---|---|---|---|
| 11 | BLOCKED `door`, rel (0,0,2), 2.0 from camera | BLOCKED `cart`, rel (2,0,0), 2.0 from camera | mean rel (1,0,1), sqrt(2) = 1.4142 | `{camId:"A", state:BLOCKED, blockerId:"door", distance:1.4142}` (tie within EPS: left first) |
| 12 | BLOCKED `door`, rel (1.5,0,2), 2.5 from camera | INSIDE `cart`, rel (0,0,2), 2.0 from camera | mean rel (0.75,0,2), sqrt(4.5625) = 2.1360 | `{camId:"A", state:INSIDE, blockerId:"cart", distance:2.1360}` (nearer hand) |
| 13 | SEEN, rel (0,0,2) | BLOCKED `door`, rel (0,0,4) | mean rel (0,0,3), 3.0 | `{camId:"A", state:SEEN, blockerId:null, distance:3.0}` (any hand SEEN wins) |
| 14 | OUT_OF_FRAME, rel (0,0,2) | OUTSIDE_SHELL, rel (0,0,4) | mean rel (0,0,3), 3.0 | `{camId:"A", state:OUT_OF_FRAME, blockerId:null, distance:3.0}` |
| 15 | Geometry, camera A: left (1.9,0.5,2.0) BLOCKED by `cab`; right (2.1,0.5,0.4) OUT_OF_FRAME (rel (0.1,-1.5,0.4), |yc| 1.5 > d 0.4) | | mean (2.0,0.5,1.2): rel (0,-1.5,1.2), distance sqrt(3.69) = 1.9209 | `{camId:"A", state:BLOCKED, blockerId:"cab", distance:1.9209}` |
| 16 | Geometry, camera A: hands inside `cab`: (1.9,0.6,1.0), (2.1,0.6,1.0) | | mean (2.0,0.6,1.0), distance sqrt(1.96+1.0) = 1.7205 | `{state:INSIDE, blockerId:"cab", distance:1.7205}` (tie in distance: left first; both `cab`) |

Pin cases (series of frames, observed flags and floorPos):
| # | Series | Expected pinPos at each unobserved frame |
|---|---|---|
| 17 | T (floorPos (1,0,1)), F (true pos (1,0,2)), F (true pos (1,0,3)) | (1,0,1) and (1,0,1). Never (1,0,2) or (1,0,3). |
| 18 | F, F, T (floorPos (2,0,2)) | null for the first two frames ("position unknown"). |
| 19 | T (floorPos (1,0,1)), F, T (floorPos (4,0,1)), F | (1,0,1) for frame 2, (4,0,1) for frame 4. |

Error cases:
| # | Input | Expected |
|---|---|---|
| 20 | `handsWorld` empty | `SUBJECT_INVALID` |
| 21 | no `floorPos` | `SUBJECT_INVALID` |
| 22 | hand point with NaN | `SUBJECT_INVALID` |
| 23 | 3 hand points | `SUBJECT_INVALID` |

## Cases added in fix 3 (see `reports/contract-fix-3.md`)
Error order (F6): shape errors (including `SUBJECT_INVALID`) come before placement errors (`CAMERA_OUTSIDE_SHELL`, `CAMERA_INSIDE_OCCLUDER`), as in the README. `observe` checks the subject first.
| # | Input | Expected |
|---|---|---|
| 24 | Camera at (2,3,0) (outside the test room) and frame `{floorPos:[2,0,2], handsWorld:[]}`. | `SUBJECT_INVALID` (not `CAMERA_OUTSIDE_SHELL`) |
| 25 | `pinPositions([{observed:true, floorPos:[NaN,0,0]}, {observed:false, floorPos:[1,0,1]}])` | `SUBJECT_INVALID` |
| 26 | `pinPositions([{observed:"false", floorPos:[1,0,1]}])` | `SUBJECT_INVALID` (a string is not a boolean) |
| 27 | `pinPositions(null)` | `SUBJECT_INVALID` |

Cases the text stated but no test checked (now numbered), and per-hand flags (F3). Test room, camera A, subject S of the table above unless said.
| # | Input | Expected |
|---|---|---|
| 28 | No cameras. | `observed` false, `groupsSeen` 0, `head`, `torso`, `hands` all `{seen:false, cameras:[]}`, `handsSeen` [false,false], `handsPerCamera` [] and `subjectPerCamera` []. |
| 29 | Camera A. Left hand (1.9,0.6,1.0), strictly inside `cab`. Right hand (2.1,1.0,2.0), SEEN (passes above `cab`, y about 1.5 at z 1.0). | hands `{seen:true, cameras:["A"]}`. The inside hand is unseen and the other decides (CON-VIS case 8 for the inside point). `handsSeen` [false,true]. |
| 30 | Camera A. Hands (1.9,1.0,2.0) and (2.1,0.5,2.0). Left: ray at y 1.55..1.45 over z 0.9..1.1, above 1.2: SEEN. Right: reaches y = 1.2 at z = 1.0667: BLOCKED by `cab`. | `handsSeen` [true,false]. `hands.seen` true, `hands.cameras` ["A"]. Head and torso as case 9: `groupsSeen` 3, `observed` true. |

## Edge cases
- Subject outside the shell: all its points are `OUTSIDE_SHELL`, so groupsSeen 0. Not an error. In CON-RUN such frames are left out by the caller (they are not a gap); see CON-RUN.
- 2 hands, one inside a proxy: that hand is unseen, the other decides.
- No cameras: groupsSeen 0, observed false, per-camera lists empty.
- Threshold is exactly 2: groupsSeen 2 is observed.

## Explicitly out of scope
- Time smoothing. One instant only. The 0.4 s rule is in CON-GAP.
- Pose estimation or inventing body parts. Only the supplied points are tested.
- Pin drawing (app).
- Identity of people. Subjects are `Subject A`, `Subject B`. No biometrics.

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
