# CON-PEEL: peel state machine

## Purpose
Mode 1. The view starts locked to the CCTV camera. A right-click peels it 22 degrees off-axis into free 3D. Esc or the button returns it.
It does not draw the scene, project video or run OrbitControls (app). It only says the state, the camera pose and which actions the app must do.
Tolerance `EPS = 1e-9` from CON-CAM.

## Interface
`createPeel(config) -> state` and `step(state, event) -> {state, pose, actions}`. Both pure.
- `config`: `{lockedPose:{position, yawDeg, pitchDeg}, pivot:[x,y,z], reducedMotion:boolean}`. Constants: `peelAngleDeg = 22`, `peelMs = 350`, `returnMs = 300`. Ease: cubic ease-out `e(u) = 1 - (1-u)^3`, u in 0..1.
- `state`: `{name, startMs, startPose, wasPlaying, freePose}`. `name` is `LOCKED`, `PEELING`, `FREE` or `RETURNING`. Initial: LOCKED.
- Events (all in integer ms of one clock): `{type:"contextmenu", tMs, wasPlaying}`, `{type:"escape", tMs}`, `{type:"returnButton", tMs}`, `{type:"tick", tMs}`, `{type:"orbitEnd", pose}` (the app reports the free pose after the user orbits).
- `pose`: `{position:[x,y,z], yawDeg, pitchDeg}` at the event's `tMs` (for `orbitEnd`, the stored free pose).
- `actions`: ordered list from `PREVENT_DEFAULT`, `PAUSE_VIDEO`, `RESUME_VIDEO`, `ORBIT_ON`, `ORBIT_OFF`.
- `createPeel` raises `PIVOT_OFF_AXIS` when the angle between the camera forward vector and the direction to `pivot` is more than 1 degree (exactly 1 is ok, EPS), when `pivot` equals the camera position, or when `pivot` is behind the camera (dot <= 0).

## Time rule
- `startMs` = the `tMs` of the event that began PEELING (the right-click) or RETURNING (Esc or button).
- `elapsed = max(0, event.tMs - startMs)`. Elapsed is never counted in ticks.
- Before any event with a `tMs` is handled, the machine first applies the time rule as if a `tick` with the same `tMs` came first: PEELING with elapsed >= 350 becomes FREE (action `ORBIT_ON`), RETURNING with elapsed >= 300 becomes LOCKED. Actions of that step come first in the list.

## States
| From | Event | To | Actions |
|---|---|---|---|
| LOCKED | contextmenu | PEELING (`startMs` = tMs, store `wasPlaying`) | PREVENT_DEFAULT, PAUSE_VIDEO |
| LOCKED | contextmenu, reducedMotion | FREE, pose = end pose, `freePose` = end pose | PREVENT_DEFAULT, PAUSE_VIDEO, ORBIT_ON |
| LOCKED | escape, returnButton, tick, orbitEnd | LOCKED | none (ignored) |
| PEELING | tick, elapsed >= 350 | FREE, pose = end pose, `freePose` = end pose | ORBIT_ON |
| PEELING | tick, elapsed < 350 | PEELING | none |
| PEELING | escape, returnButton | RETURNING (`startMs` = tMs, `startPose` = current peel pose) | none |
| PEELING, FREE, RETURNING | contextmenu | same | PREVENT_DEFAULT only |
| FREE | orbitEnd(pose) | FREE, `freePose` = pose | none |
| FREE | escape, returnButton | RETURNING (`startMs` = tMs, `startPose` = `freePose`) | ORBIT_OFF |
| FREE | escape, returnButton, reducedMotion | LOCKED, pose = `lockedPose` | ORBIT_OFF, and RESUME_VIDEO if `wasPlaying` |
| RETURNING | tick, elapsed >= 300 | LOCKED, pose = `lockedPose` | RESUME_VIDEO if `wasPlaying` |
| RETURNING | tick, elapsed < 300 | RETURNING | none |
| RETURNING | escape, returnButton, orbitEnd | RETURNING | none (ignored; the timer is not restarted) |
| PEELING, RETURNING | orbitEnd | same | none (ignored) |

The page's own context menu is blocked (`PREVENT_DEFAULT`) on every `contextmenu`. The Return button is enabled in PEELING and FREE only (app).
If no `orbitEnd` was reported, `freePose` is the end pose.

## Pose rules
- End pose of the peel: the whole camera pose is turned about the vertical axis through `pivot` by +22 degrees. Position: `rel = position - pivot`; `x' = x*cos(a) + z*sin(a)`, `z' = -x*sin(a) + z*cos(a)`; y is unchanged. `yawDeg' = yawDeg + a`. Pitch is unchanged. The pivot stays at the same place in the view.
- PEELING at elapsed `t`: `a = 22 * e(t/350)`.
- RETURNING at elapsed `t` from start pose `S` to `lockedPose` `L`, weight `w = e(t/300)`: `position = S + w*(L - S)`; yaw moves along the shortest turn: `yaw = S.yaw + w*wrap(L.yaw - S.yaw)` with `wrap` into (-180, 180]; pitch `= S.pitch + w*(L.pitch - S.pitch)`. The output yaw is normalised to (-180, 180].
- Reduced motion: no in-between poses. Peel and return are one step.

## Behaviour cases
Camera `position (4,2,0)`, yaw 0, pitch -30. `pivot = pos + 4*forward = (4,0,-3.4641)` (on the optical axis; CON-CAM case 1). cos 22 = 0.927184, sin 22 = 0.374607. Times are `tMs` of events.
| # | Situation | Expected |
|---|---|---|
| 1 | LOCKED, contextmenu at tMs 1000, wasPlaying true | state PEELING, startMs 1000, pose = lockedPose (a = 0), actions [PREVENT_DEFAULT, PAUSE_VIDEO]. |
| 2 | Then tick at 1175 | PEELING. u = 0.5, e = 0.875, a = 19.25 degrees. |
| 3 | Then tick at 1350 | FREE. a = 22. Position = (5.2977, 2, -0.2522), yawDeg = 22, pitchDeg = -30. (rel to pivot (0,2,3.4641): x' = 3.4641*sin22 = 1.2977, z' = 3.4641*cos22 = 3.2119, so x = 4+1.2977, z = -3.4641+3.2119.) The pivot still projects to the image centre. Actions [ORBIT_ON]. |
| 4 | tick at 1349 instead | still PEELING, a = 22*(1-(1/350)^3) = 21.9999995. |
| 5 | Esc at 1175 in PEELING | RETURNING from a = 19.25, startMs 1175, actions []. At tick 1325 (150 ms): w = 0.875, yaw = 19.25*0.125 = 2.40625. At tick 1475: LOCKED, pose = lockedPose, actions [RESUME_VIDEO]. |
| 6 | Esc in FREE with `freePose` position (0,4,4), locked (4,2,0), yaw and pitch equal | actions [ORBIT_OFF]. At 150 ms: position = (3.5, 2.25, 0.5). At 300 ms: LOCKED, position (4,2,0). |
| 7 | Esc in LOCKED | no change, actions []. |
| 8 | contextmenu while PEELING at tMs 1100 | state PEELING, startMs stays 1000, actions [PREVENT_DEFAULT] only. |
| 9 | contextmenu while FREE | state FREE, actions [PREVENT_DEFAULT]. |
| 10 | returnButton while LOCKED | no change, actions []. |
| 11 | reducedMotion, contextmenu in LOCKED, wasPlaying true | state FREE at once, pose = end pose of case 3, actions [PREVENT_DEFAULT, PAUSE_VIDEO, ORBIT_ON]. No PEELING state is seen. |
| 12 | reducedMotion, Esc in FREE, wasPlaying false | LOCKED, pose = lockedPose, actions [ORBIT_OFF]. |
| 12b | reducedMotion, Esc in FREE, wasPlaying true | LOCKED, actions [ORBIT_OFF, RESUME_VIDEO]. Same for returnButton. |
| 13 | wasPlaying true, full peel and return (cases 1, 3, 6 path) | RESUME_VIDEO appears once, in the step that enters LOCKED, not before. |
| 14 | wasPlaying false, full peel and return | RESUME_VIDEO never appears. PAUSE_VIDEO still appears at the peel start. |
| 15 | Second Esc during RETURNING | actions [], startMs unchanged. |
| 16 | PEELING, tick with elapsed 5000 | FREE with the end pose in one step, actions [ORBIT_ON]. |
| 17 | PEELING, Esc at elapsed 400 | actions [ORBIT_ON, ORBIT_OFF]: it becomes FREE first, then RETURNING from the end pose. |
| 18 | FREE, orbitEnd(X), then Esc | RETURNING starts from X. |
| 19 | LOCKED, orbitEnd(X) | ignored. |
| 20 | RETURNING from `freePose` yaw 350, locked yaw 0, same pitch, tick at 150 ms | w = 0.875, shortest turn is +10: yaw = 350 + 8.75 = 358.75, written as -1.25. |
| 21 | Event with tMs earlier than startMs | elapsed 0 (pose = start pose). |

Pivot cases (`createPeel`). Camera position (0,1.5,0), yaw 0, pitch 0:
| # | Pivot | Expected |
|---|---|---|
| 22 | position + 4*(-sin 1deg, 0, -cos 1deg), computed in code | ok (exactly 1.0 degree off axis, EPS) |
| 23 | position + 4*(-sin 1.1deg, 0, -cos 1.1deg), computed in code | `PIVOT_OFF_AXIS` |
| 24 | pivot = camera position | `PIVOT_OFF_AXIS` |
| 25 | pivot (0,1.5,4), behind the camera | `PIVOT_OFF_AXIS` |
| 26 | pivot (0,1.5,-4), on the axis | ok |

## Edge cases
- Large tick gap (a tab sleeps): clamped by the time rule; no in-between states are visible.
- Negative elapsed (clock goes back): treated as 0.
- `peelAngleDeg` is not changeable at run time. Between 18 and 25 is the spec range; 22 is chosen.
- Esc pressed while a video seek is pending: the state machine ignores the video.

## Explicitly out of scope
- Fading the floor ticks and contour edges (app, follows PEELING progress).
- OrbitControls limits and damping.
- Playing or seeking video, the master clock.
- Touch input (right-click only in the demo).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [ ] Implementation matches this contract
- [ ] Golden tests exist for every behavior case above
