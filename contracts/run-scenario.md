# CON-RUN: runScenario and loaders

## Purpose
`runScenario(scene, scenario)` is the one entry point that turns a scene and a scenario into events. It checks the scale first, then builds the samples for CON-OBS and CON-GAP.
This contract also fixes the loaders that rename data-file fields into the CONTRACT names the other contracts use.
It does not compute coverage (CON-COV is called separately by the planner, with no scenario) and does not draw.
Tolerance `EPS = 1e-9` from CON-CAM.

## Loaders
Engine functions take CONTRACT names. Loaders read the data files once.

Loader rules (fix 3 F12):
- A loader returns a deep copy. Changing the loaded object never changes the object that was passed in, and the reverse.
- `loadScene(x)` with `x` null or not an object, or with a missing or malformed `shell` (not two 3-number arrays, min < max on every axis): `SHELL_INVALID`. `cameras`, `furniture`, `occluders` present but not lists: `CAMERA_INVALID`, `PROXY_INVALID`, `OCCLUDER_INVALID`. A missing list means an empty list.
- `loadScenario(x)` with `x` null or not an object: `SAMPLES_INVALID`. `subjects` present but not a list: `SUBJECT_INVALID`. `occluders` present but not a list: `OCCLUDER_INVALID`.
- A loader never throws a bare `TypeError`. `runScenario` with an undefined or null scene or scenario still gives `SCALE_MISSING` first (the guard runs before anything else).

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
2. Validate shape: shell, cameras (CON-CAM), proxies and occluder join (CON-VIS), `hz`, then every subject (fix 3 F6, F16). Error order as the README: all shape errors come before any placement error (`CAMERA_OUTSIDE_SHELL`, `CAMERA_INSIDE_OCCLUDER`). `hz` missing or not > 0: `SAMPLES_INVALID`. `dtMs = 1000 / hz`, not rounded (fix 3 F1). Subject shape: `id` must be a non-empty string and unique among subjects (`SUBJECT_INVALID`); every frame needs a finite `t` and a valid subject frame (CON-OBS: `floorPos` 3 finite numbers, `handsWorld` 1 or 2 finite points), else `SUBJECT_INVALID`.
3. For each subject, in input order:
   - `tMs = round(t * 1000)` for every frame. `tMs` must be strictly increasing, else `SAMPLES_INVALID`.
   - A frame whose `floorPos` is outside the shell is left out (the person is not in the room). It ends the current span. There is no floor tolerance beyond EPS: `floorPos` y = -0.03 is outside a shell that starts at y = 0. Each run of consecutive left-out frames is reported in the subject's `outsideRoom` list (see Output), so nothing is dropped silently (fix 3 F16).
   - Spans: consecutive kept frames are in one span while `|step - dtMs| < 1` (fix 3 F1; with `dtMs` 100 that is exactly 100). A step with `step - dtMs >= 1` starts a new span (the subject was not present in between). A step with `step - dtMs <= -1` is `SAMPLES_INVALID`. Frame times are rounded once (`tMs = round(t*1000)`) and the rounded steps may differ by 1 ms from the period (30 Hz gives steps of 33 and 34). `detectEvents` gets `{dtMs: 1000/hz, subjectId}`; spans and events use the unrounded period.
4. For each frame: proxies = fixed furniture + every occluder posed at that `tMs` (CON-VIS pose rule, `t = tMs/1000`). Compute CON-OBS with all cameras. Build the CON-GAP sample: `observed`, `handsSeen = hands.seen`, `handsMean` = mean of `handsWorld`, `handsWorld`, `handsSeenEach` (= CON-OBS `handsSeen`, fix 3 F3), `floorPos`, `handsPerCamera`, `subjectPerCamera`.
5. Per span: `detectEvents(samples, {subjectId})` (CON-GAP). Series never cross spans: no pin memory across a span start (shortcut: upgrade if a demo needs it).
6. Per frame in the output, `pin` = `null` when observed; when not observed, `pin = {pos}` with `pos` from the CON-OBS pin rule (last observed `floorPos` of the same span, else null).

## Output
`{subjects:[{id, spans:[{frames:[{tMs, observed, groupsSeen, head:{seen}, torso:{seen}, handsSeen:[left,right], pin}], events:[...]}], outsideRoom:[{startMs, endMs}]}], events:[...]}`
- Frame (fix 3 F3): `head.seen` and `torso.seen` are booleans. `handsSeen` has one boolean per hand, in `handsOrder` (left, right). The app draws a body part only when its flag is true. `groupsSeen` and `observed` are as before.
- `outsideRoom` (fix 3 F16): one entry per run of consecutive left-out frames of that subject, `startMs` = `tMs` of the first left-out frame, `endMs` = `tMs` of the last one + `dtMs`. Empty list when none. The UI says "not in the room" for these ranges. Frames missing from the data (a gap in `t`) are not listed: that is "not present", not "outside".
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

## Cases added in fix 3 (see `reports/contract-fix-3.md`)
Same tiny test scene unless a row says otherwise. Numbers by hand and `reports/derive-fix-3.py` (steps and durations for every `hz`), not the engine.

Fractional frame period (F1). Subject `S2` as in case 8 (hands y 0.5, `floorPos` (2,0,0.04), every point out of frame), 60 frames at `t = k/hz`, k = 0..59. Rounded step sizes: hz 30: 33 and 34; hz 24: 41 and 42; hz 15: 66 and 67; hz 60: 16 and 17. Each step is within 1 ms of the period, so it stays in one span.
| # | hz | Expected |
|---|---|---|
| 13a | 30 | One span of 60 frames, `observed` false in all, no error. Two events in this order: `BLIND_SPOT_GAP`, `SUBJECT_UNOBSERVED`. Each: startMs 0, durationMs 2000 (60 x 33.3333), endMs 2000, occluderId "NO_COVERAGE", worldPin null, openEnded true. Compare numbers to 0.001. |
| 13b | 24 | The same, durationMs 2500 (60 x 41.6667), endMs 2500. One span of 60 frames. |
| 13c | 15 | The same, durationMs 4000 (60 x 66.6667), endMs 4000. |
| 13d | 60 | The same, durationMs 1000 (60 x 16.6667), endMs 1000. |
| 13e | 10, frames t = 0.0 and 0.099 (step 99, period 100, difference -1) | `SAMPLES_INVALID` |
| 13f | 10, frames t = 0.0 and 0.101 (step 101, difference +1) | Two spans of 1 frame, no error. |

Added in fix 4 (adversarial-2 M8). Engine time is integer or exact ms; float noise such as `2000.0000000000002` is not allowed in event times.
| # | hz | Expected |
|---|---|---|
| 13g | 30, the run of case 13a | For both events, `endMs` and `durationMs` are finite and within 1e-9 of 2000 (not 0.001 as in 13a). 60 x 1000/30 = 2000 exactly. |

Per-hand flags (F3):
| # | Input | Expected |
|---|---|---|
| 14 | One subject `S`, one frame t = 0. `floorPos` (2,0,2). Hands (1.9,1.0,2) and (2.1,0.5,2) (left, right). | One span, one frame: `observed` true, `groupsSeen` 3, `head.seen` true, `torso.seen` true, `handsSeen` [true,false], `pin` null. Left hand: the ray from (2,2,0) is at y 1.55 at z = 0.9, above `cab` (1.2): SEEN. Right hand: reaches y = 1.2 at z = 1.0667, inside `cab`: BLOCKED (as CON-OBS case 30). No event (one frame is 100 ms). |

Error order (F6):
| # | Input | Expected |
|---|---|---|
| 15 | Scene camera A at (2,3,0) (outside the shell), subject frame with `floorPos` [NaN,0,2]. | `SUBJECT_INVALID` (shape before `CAMERA_OUTSIDE_SHELL`) |
| 22 | Fixed proxy with min = max on x, and scene camera A at (2,3,0). | `PROXY_INVALID` (shape before placement) |

Subjects and the room (F16):
| # | Input | Expected |
|---|---|---|
| 16 | Two subjects with `id` "S". | `SUBJECT_INVALID` |
| 17 | A subject with no `id`. Same for `id` "" and `id` 5. | `SUBJECT_INVALID` |
| 18 | Case 7 input, but the frame at t = 0.3 has `floorPos` (2,-0.03,2) (inside x and z, below the floor of the shell). | Frame dropped (no tolerance beyond EPS). Two spans: t 0.0 to 0.2 and t 0.4 to 0.6. `outsideRoom` = [{startMs:300, endMs:400}]. |
| 19 | The same frame with `floorPos` (2,-5e-10,2). | Kept (within EPS of y = 0). One span of 7 frames, `outsideRoom` = []. |
| 20 | Frames t = 0.0 to 0.6. `floorPos` outside the shell at t = 0.2, 0.3 and 0.5. | Spans: [0.0, 0.1], [0.4], [0.6] (2, 1 and 1 frames). `outsideRoom` = [{startMs:200, endMs:400}, {startMs:500, endMs:600}]. The two adjacent frames make one range. |
| 21 | Subject `S3`, frames t = 0.0, 0.1, 0.2, all with `floorPos` (2,0,3.5). | `spans` = [], no events, `outsideRoom` = [{startMs:0, endMs:300}]. No error. |

Loaders (F12):
| # | Input | Expected |
|---|---|---|
| L4 | `loadScene({})` | `SHELL_INVALID` |
| L5 | `loadScene(null)` | `SHELL_INVALID` |
| L6 | Load a scene and a scenario from JSON objects. Then set `scene.cameras[0].position[0] = 99` and `scenario.occluders[0].keyframes[0].rotYDeg = 77`. | The source JSON objects are unchanged (deep copies). |
| L7 | `loadScene` of a file with `cameras: "x"` | `CAMERA_INVALID` |
| L8 | `loadScenario(null)` | `SAMPLES_INVALID` |
| L9 | `loadScenario` of a file with `subjects: "x"` | `SUBJECT_INVALID` |
| L10 | `loadScene` of a file with shell min (0,0,0) and max (0,2.5,3) | `SHELL_INVALID` |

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
- Explaining a cause. The scenario README says a door hides the hands. That is a claim. The engine reports the blocker it finds by geometry (`wardrobe`, the body, in the real data). The engine result stands; the README text does not override it (fix 3 F19).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [ ] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
