# CON-RUN: runScenario and loaders

## Purpose
`runScenario(scene, scenario)` is the one entry point that turns a scene and a scenario into events. It checks the scale first, then builds the samples for CON-OBS and CON-GAP.
This contract also fixes the loaders that rename data-file fields into the CONTRACT names the other contracts use.
It does not compute coverage (CON-COV is called separately by the planner, with no scenario) and does not draw.
Tolerance `EPS = 1e-9` from CON-CAM.

## Loaders
Engine functions take CONTRACT names. Loaders read the data files once.

`loadScene(roomShellJson) -> scene`:
| Data field | Contract field |
|---|---|
| `shell.min`, `shell.max` | `shell.min`, `shell.max` (`doorOpening` is ignored) |
| `furniture[]` `{id, min, max}` | fixed `proxies` (the `kind`, `label`, `basis`, `note` fields are ignored) |
| `occluders[]` `{id, localMin, localMax, pivot, keyframes}` | oriented shapes `{id, localMin, localMax, shellPivot}`; the shell `keyframes` are kept but ignored when a scenario occluder with that id exists (CON-VIS join rule) |
| `cameras[]` `{id, position, yawDeg, pitchDeg, rollDeg, fovDeg, resolution:[w,h]}` | `{id, position, yawDeg, pitchDeg, rollDeg, vFovDeg: fovDeg, imageW: w, imageH: h}` |
| `walkableFloor.outer`, `walkableFloor.holesRectXZ` | `floorRect` and `holes` of CON-COV |
| `pointsTransform.scaleRef`, `pointsTransform.scale` | `scene.scaleRef`, `scene.scale` (CON-SCALE). No `pointsTransform`: both undefined. |

`loadScenario(scenarioJson) -> scenario`:
| Data field | Contract field |
|---|---|
| `hz` | `hz` (frames per second, number > 0) |
| `scaleRef` | `scaleRef` |
| `handsOrder` | `handsOrder` (left, right; informational) |
| `occluders[]` `{id, pivot, interpolation, keyframes}` | the same names |
| `subjects[]` `{id, label, frames[]}`; frame `{t, floorPos, handsWorld, ...}` | the same; extra frame fields are ignored |

Adapter case (L1): shell camera `cam1` `{position [0.12,2.6,0.12], yawDeg -112.1, pitchDeg -63.9, rollDeg 0.0, fovDeg 50.0, resolution [1280,720]}` loads as `{id:"cam1", position:[0.12,2.6,0.12], yawDeg:-112.1, pitchDeg:-63.9, rollDeg:0, vFovDeg:50, imageW:1280, imageH:720}`.
Adapter case (L2): shell `pointsTransform.scaleRef = {factorApplied:1.0, basis:"GUESS", ...}` and `scale: 1.0` load as `scene.scaleRef.factorApplied = 1.0`, `scene.scale = 1.0`.
Adapter case (L3): a camera with `resolution: [1280]` (one number) -> `CAMERA_INVALID`.

## Inputs
`scene` and `scenario` as loaded above. `scenario.occluders` may be empty.

## Rule (in this order)
1. `checkScale(scene, scenario)` (CON-SCALE). Any `SCALE_*` error ends the run. No visibility call happens before it.
2. Validate shape: cameras (CON-CAM), proxies and occluder join (CON-VIS), `hz`. Error order as in CON-VIS. `hz` missing or not > 0: `SAMPLES_INVALID`. `dtMs = round(1000 / hz)`.
3. For each subject, in input order:
   - `tMs = round(t * 1000)` for every frame. `tMs` must be strictly increasing, else `SAMPLES_INVALID`.
   - A frame whose `floorPos` is outside the shell is left out (the person is not in the room). It ends the current span.
   - Spans: consecutive kept frames are in one span while each step equals `dtMs`. A step larger than `dtMs` starts a new span (the subject was not present in between). A step smaller than `dtMs` is `SAMPLES_INVALID`.
4. For each frame: proxies = fixed furniture + every occluder posed at that `tMs` (CON-VIS pose rule, `t = tMs/1000`). Compute CON-OBS with all cameras. Build the CON-GAP sample: `observed`, `handsSeen = hands.seen`, `handsMean` = mean of `handsWorld`, `floorPos`, `handsPerCamera`, `subjectPerCamera`.
5. Per span: `detectEvents(samples, {subjectId})` (CON-GAP). Series never cross spans: no pin memory across a span start (shortcut: upgrade if a demo needs it).
6. Per frame in the output, `pin` = `null` when observed; when not observed, `pin = {pos}` with `pos` from the CON-OBS pin rule (last observed `floorPos` of the same span, else null).

## Output
`{subjects:[{id, spans:[{frames:[{tMs, observed, groupsSeen, pin}], events:[...]}]}], events:[...]}`
- `events` = all events of all subjects, sorted by `startMs`, then `type` (code-point order), then `subjectId` (code-point order).
- Each event has `subjectId`. The app maps ids to labels and camera ids to camera labels.
- No coverage numbers. No scenario beat times. The beat times in the scenario README (about 8.2, 11.2, 22.2, 23.7 s) are claims, not ground truth, and no golden test asserts them. Ground truth for the real scenario comes from an independent geometry script, not from the engine.

## Test scene (tiny)
Shell (0,0,0)-(4,2.5,3). Fixed proxy `cab`: min (1.5,0,0.9), max (2.5,1.2,1.1). One camera `A`: position (2,2,0), yaw 180, pitch 0, `fovDeg` 90, `resolution` [1000,1000] (same as CON-VIS camera A). No occluders. Scenario `hz` 10. Both `scaleRef` = `{factorApplied:1.0, basis:"GUESS"}`.
Subject `S`: `floorPos` (2,0,2) in every frame, so head (2,1.60,2) and torso (2,1.20,2) are SEEN by A (CON-OBS case 9). Hands x = 1.9 and 2.1 at z = 2.0. Hands y per frame: 1.0 (SEEN: the segment passes above `cab` at y about 1.5) or 0.5 (BLOCKED by `cab`).

## Behaviour cases
| # | Input | Expected |
|---|---|---|
| 1 | Frames t = 0.0, 0.1, ..., 0.7 (8 frames). Hands y = 1.0 at t 0.0, 0.1, 0.6, 0.7 and 0.5 at t 0.2 to 0.5. | One span of 8 frames. Every frame `observed` true (groupsSeen 3 at y 1.0, 2 at y 0.5), `pin` null. One event: `{type:"BLIND_SPOT_GAP", subjectId:"S", startMs:200, endMs:600, durationMs:400, occluderId:"cab", worldPin:[2.0,1.0,2.0], lastObservedCam:"A", lastObservedMs:100, openEnded:false}`. No `SUBJECT_UNOBSERVED`. `worldPin` is the hands mean at t = 100 ms, not the unseen (2.0,0.5,2.0). |
| 2 | Frames t = 0.0, 0.1, 0.2, then 0.8, 0.9. Hands y = 1.0 all frames. | Two spans (3 and 2 frames). No events. No error: a missing stretch is "not present". |
| 3 | `scenario.scaleRef.factorApplied` = 1.2, and the scene camera has a NaN position. | `SCALE_MISMATCH` thrown. The NaN camera is never reported (`CAMERA_INVALID` is not raised) and no CON-VIS or CON-OBS function is called (test with a call counter). |
| 4 | Frames t = 0.0, 0.05 | `SAMPLES_INVALID` (step 50 ms < dtMs 100). |
| 5 | Frames with the same `t` twice | `SAMPLES_INVALID`. |
| 6 | `hz` missing | `SAMPLES_INVALID` |
| 7 | Frame t = 0.3 has `floorPos` (2,0,3.5) (outside the shell), others normal at t = 0.0 to 0.6. | Frame 0.3 is dropped. Two spans: t 0.0 to 0.2 and t 0.4 to 0.6. |
| 8 | Subject `S2` frames t = 0.0 to 0.4 (5 frames), `floorPos` (2,0,0.04), hands (1.9,0.5,0.04) and (2.1,0.5,0.04). Every point is at d = 0.04 < 0.05 from A: OUT_OF_FRAME. | `observed` false in all 5 frames, `pin = {pos:null}`. Two events, in this order: `BLIND_SPOT_GAP` and `SUBJECT_UNOBSERVED`, both `startMs 0, endMs 500, durationMs 500, occluderId "NO_COVERAGE", worldPin null, lastObservedCam null, lastObservedMs null, openEnded true`. |
| 9 | Subjects `S` (case 1) and `S2` (case 8) together | `events` sorted: S2's two events (startMs 0) first, then S's gap (startMs 200). Within startMs 0: `BLIND_SPOT_GAP` before `SUBJECT_UNOBSERVED`. |
| 10 | Frame `t = 0.30000000000000004` (float noise) | `tMs` = 300. Rounding at the edge. |
| 11 | Scenario occluder `ghost` with no shell occluder | `OCCLUDER_INVALID` (after the scale check passes). |
| 12 | Scene with no cameras | No error. Every sample is unseen, so runs of 400 ms or more give events with occluder `NO_COVERAGE`. |

## Edge cases
- The same loader and engine run on the real files. Their numbers are checked by an independent script, not by hand here.
- A subject with an empty frame list: no spans, no events, no error.
- A subject whose frames are all outside the shell: no spans.
- Door pose is computed per frame from `tMs`, so a door moving during a run is handled per frame.

## Explicitly out of scope
- Coverage numbers (CON-COV, planner).
- Drawing, video, UI text.
- Resampling frames or interpolating subjects.
- Assertions about scenario beat times.

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [ ] Implementation matches this contract
- [ ] Golden tests exist for every behavior case above
