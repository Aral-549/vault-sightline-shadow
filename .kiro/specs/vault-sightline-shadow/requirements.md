# Requirements: Vault Sightline Shadow (demo cut)

## Introduction
Vault Sightline Shadow turns fixed CCTV views of one room into a 3D audit view. It shows what the cameras saw and where they were blind. It never invents unseen content.
Demo scope: mode 1 (right-click peel), mode 2 (live blind-spot guard), mode 5 (camera-coverage planner).
Parked, not built: mode 3 (spatial policy), mode 4 (who saw the PIN), DORI px/m, Honesty Score.
The demo room is the scanned room (`data/scene/room-shell.json`). Scale is a guess, +/-20%. The story may say "vault"; the numbers are the room's.

Each requirement lists the contract that defines its exact numbers (see `contracts/README.md`).

## Requirements

### R1. Camera conventions
**User story:** As an engineer, I want one set of axes and angle signs, so that data, engine and scene agree.
1. THE system SHALL use a right-handed frame with Y up, metres, floor at y = 0. (CON-CAM)
2. THE system SHALL treat yaw 0 as looking along -Z and positive yaw as counter-clockwise seen from above; positive pitch looks up. (CON-CAM)
3. WHEN a camera has a non-zero roll THEN the system SHALL refuse it with `ROLL_UNSUPPORTED`. (CON-CAM)
4. THE system SHALL project a world point to a pixel as defined in CON-CAM, with the origin at the top-left. (CON-CAM)

### R2. Visibility
**User story:** As an auditor, I want to know whether a camera sees a point, so that blind spots are computed, not guessed.
1. THE engine SHALL decide visibility by CPU rays against the box shell and box proxies, never against the point cloud. (CON-VIS)
2. WHEN the segment from camera to point enters the interior of a proxy before the point THEN the point SHALL be not visible and the first such proxy SHALL be named. (CON-VIS)
3. WHEN a point lies outside the frame, or closer than 0.05 m along the view axis THEN it SHALL be not visible with reason `OUT_OF_FRAME`. (CON-VIS)
4. WHEN a movable occluder is queried at time t THEN the system SHALL use its pose interpolated linearly between keyframes and held outside them, with the box shape from the scene and the motion from the scenario joined by id. (CON-VIS)
6. THE engine SHALL use one tolerance of 1e-9 for every boundary test. (CON-CAM)
5. IF the input is malformed (camera outside the shell, NaN point, bad proxy) THEN the engine SHALL raise a named error and SHALL NOT return "not visible". (CON-VIS)
7. IF the shell is malformed (null, wrong types, zero width) THEN the engine SHALL raise `SHELL_INVALID`. IF a shell occluder has no usable pivot, `OCCLUDER_INVALID`; IF a furniture id equals an occluder id, or a proxy has both box forms, `PROXY_INVALID`; IF a pose `tMs` is not a finite integer, `OCCLUDER_INVALID`. (CON-VIS #50 to #54, #61 to #63)
8. THE ray test and the inside test SHALL use the same box, shrunk by EPS, so touching is never a block. (CON-VIS #48, #49)
9. WHEN two blockers are equally near (within EPS) THEN the first-entered blocker, then the lowest id, SHALL be named. (CON-VIS, CON-GAP #49, #50)

### R3. Observed rule
**User story:** As an auditor, I want one rule for "this person was seen", so that the mannequin and the gap alert never disagree.
1. THE engine SHALL count a body group (head, torso, hands) as seen when at least one of its points is seen by at least one camera. (CON-OBS)
2. THE engine SHALL mark a person observed when 2 or more of the 3 groups are seen. (CON-OBS)
3. WHEN a person is observed THEN the app SHALL draw a neutral mannequin showing only the seen groups. (CON-OBS)
4. WHEN a person is not observed THEN the app SHALL draw a non-human pin and SHALL NOT draw a mannequin. (CON-OBS)
5. IF a subject frame has no `floorPos` or no hands THEN the engine SHALL raise `SUBJECT_INVALID`. (CON-OBS)
6. THE pin SHALL sit at the last position where the person was observed. IF there is none THEN the pin position SHALL be null and the app SHALL show "position unknown". THE system SHALL NOT use the unseen ground-truth position. (CON-OBS, CON-GAP, CON-RUN)
7. THE engine SHALL summarise, per camera, the hands and the whole subject as `SEEN`, `BLOCKED`, `INSIDE` or `OUT_OF_FRAME`, with the blocker id and the distance. Ties are equal within EPS, then the lowest camera id. (CON-OBS #11 to #16, #30)
8. THE engine SHALL report, for each frame, which parts were seen: `head.seen`, `torso.seen` and `handsSeen [left, right]`, so the app draws only seen parts and never a part no camera saw. (CON-OBS #30, CON-RUN #14)
9. IF a pin input is malformed THEN the engine SHALL raise `SUBJECT_INVALID`, not a bare `TypeError`. (CON-OBS #25 to #27; shape before placement #24)

### R4. Blind-spot gap detection (mode 2)
**User story:** As an auditor, I want an event when someone's hands were out of every camera's sight, so that I can review that moment.
1. WHEN the hands group is unseen for 400 ms or longer THEN the engine SHALL emit one `BLIND_SPOT_GAP` event with start, end and duration. (CON-GAP)
2. WHEN the hands are unseen for less than 400 ms THEN the engine SHALL emit no event. (CON-GAP)
3. THE engine SHALL NOT merge two gaps separated by a seen sample. (CON-GAP)
4. THE event SHALL name the occluder that blocked the nearest camera most often during the gap, or `NO_COVERAGE` when no camera was blocked. (CON-GAP)
5. THE event SHALL carry a world pin at the position where the hands were last seen (null when there is none), and the last camera and time that saw them. WHEN only one hand was seen at that moment THEN the pin SHALL be that hand alone, never the mean with the unseen hand. (CON-GAP #38 to #41, CON-RUN #14)
6. IF the samples are uneven, not increasing, or missing hands THEN the engine SHALL raise `SAMPLES_INVALID`. This includes a state that is not one of the four names, BLOCKED or INSIDE without `blockerId`, null entries, a NaN `distance` and bad `options`. (CON-GAP #31 to #37, #42 to #48, #54)
7. THE app SHALL mark each event on the timeline and place the pin in the 3D view. (CON-GAP; app only)
8. WHEN a person is not observed for 400 ms or longer THEN the engine SHALL emit one `SUBJECT_UNOBSERVED` event with the same run, duration and attribution rules. (CON-GAP)
9. WHEN no camera is blocked during a run THEN the occluder SHALL be `NO_COVERAGE`, and the app SHALL word it "outside every camera's view", not "hidden by an object". (CON-GAP; wording app only)
10. WHEN the hands are inside a solid proxy THEN the occluder SHALL be that proxy. (CON-GAP, CON-VIS)
11. THE frame period SHALL be the unrounded `1000/hz` ms. A step is valid when it differs from that period by less than 1 ms. A run of n frames lasts `n x dtMs`, may be fractional, and counts as a gap when it is at least 400 ms (within EPS). So 30 Hz, 24 Hz, 15 Hz and 60 Hz data are all accepted and lose no event. (CON-GAP #51 to #55, CON-RUN #13a to #13f)

### R5. Coverage planner (mode 5)
**User story:** As a security planner, I want live coverage numbers while I move cameras, so that I can close blind areas.
1. THE engine SHALL test a 0.25 m grid of cell centres over the walkable floor at y = 0.05 m and y = 1.05 m. (CON-COV)
2. THE engine SHALL return % visible, % mutual blind (seen by no camera) and mutual blind area in m^2 for each height. (CON-COV)
3. THE engine SHALL leave out grid points inside furniture proxies or floor holes. (CON-COV)
4. WHEN the cameras or the door angle change THEN the app SHALL recompute and show the new numbers; the same input SHALL give the same output. (CON-COV; app only for the refresh)
5. IF no walkable point remains at either height THEN the engine SHALL raise `GRID_EMPTY` and SHALL NOT return a partial result. A total of 0 is checked first. (CON-COV #15, #38)
6. IF a camera is outside the shell THEN the engine SHALL raise `CAMERA_OUTSIDE_SHELL` and SHALL NOT clamp it; the app SHALL show the error. (CON-COV, CON-VIS)
7. IF a floor hole is malformed (NaN, min above max, not 4 numbers, not a list) THEN the engine SHALL raise `HOLE_INVALID` and SHALL NOT ignore it. (CON-COV #23 to #26, #41)
8. IF a grid height (0.05 m or 1.05 m) lies outside the shell THEN the engine SHALL raise `HEIGHT_OUTSIDE_SHELL`, not report the area as blind. (CON-COV #27 to #29, #43, #44)
9. IF a summary is impossible (`seen` not an integer in 0 to total) THEN the engine SHALL raise `SUMMARY_INVALID`. (CON-COV #30 to #35)
10. IF the floor outline is a bowtie or any of its 4 edges is not axis-parallel THEN the engine SHALL raise `FLOOR_NOT_RECT`. (CON-COV #36, #37)
11. Shape errors SHALL come before placement errors. (CON-COV #40 to #44, README error order)

### R6. Scale guard
**User story:** As a presenter, I want wrong-scale results to be impossible, so that numbers are never silently wrong.
1. WHEN the scenario `scaleRef` differs from the scene `scaleRef` THEN the engine SHALL refuse to run and SHALL return no events or coverage. (CON-SCALE)
2. IF either `scaleRef` is missing or invalid THEN the engine SHALL refuse with `SCALE_MISSING` or `SCALE_INVALID`. (CON-SCALE)
3. THE app SHALL show the refusal in the page and SHALL NOT rescale. (CON-SCALE; app only)
4. THE app SHALL show a visible note that scale is a guess, +/-20%, while the scene basis is GUESS. (App only)
5. THE app SHALL show, in the UI and the README, these limits in plain words: no ceiling scan, guessed camera mounts, furniture as box proxies, and that the camera views are renders of the scan. (App only)

### R6b. Run scenario
**User story:** As an engineer, I want one entry point with one defined output, so that the engine and the tests agree.
1. WHEN `runScenario` is called THEN it SHALL check the scale before any visibility work. (CON-RUN, CON-SCALE)
2. THE loaders SHALL rename data-file fields to contract names (`fovDeg`, `resolution`, `pointsTransform.scaleRef`). (CON-RUN)
3. THE engine SHALL split each subject's frames into presence spans and SHALL NOT resample or interpolate. (CON-RUN)
4. THE output SHALL list events sorted by start time, kind and subject, each with its subject id. (CON-RUN)
5. THE golden tests SHALL NOT assert beat times written in the scenario README. (CON-RUN)
6. THE loaders SHALL throw coded errors on null or wrong types (`loadScene(null)` is `SHELL_INVALID`, `loadScenario(null)` is `SAMPLES_INVALID`, bad lists are `CAMERA_INVALID`, `PROXY_INVALID`, `OCCLUDER_INVALID` or `SUBJECT_INVALID`) and SHALL return deep copies. (CON-RUN #L4 to #L10)
7. THE engine SHALL check subject shape, `hz` and times before any placement. A subject with a missing, empty or duplicate id, or a frame time that is not finite, is `SUBJECT_INVALID`. (CON-RUN #15 to #17, #22)
8. THE output SHALL list per subject `outsideRoom`: the time ranges of frames left out because they lie outside the shell. Those frames are not gaps and are never hidden. No floor tolerance beyond EPS. (CON-RUN #18 to #21, CON-RUN case 7)
9. A step 1 ms or more larger than the period starts a new span; a step of -1 ms or less is `SAMPLES_INVALID`, between every pair of consecutive frames. (CON-RUN #13a to #13f)

### R7. Right-click peel (mode 1)
**User story:** As a viewer, I want to start in the flat CCTV view and open it into 3D, so that I see what the camera sees and what it misses.
1. THE app SHALL start locked to the CCTV camera pose. (CON-PEEL)
2. WHEN the user right-clicks in LOCKED THEN the app SHALL pause the video, block the browser menu and ease the camera 22 degrees off-axis over 350 ms (cubic ease-out), then allow free orbit. (CON-PEEL)
3. WHEN the user presses Esc or Return to CCTV in PEELING or FREE THEN the app SHALL return to the locked pose in 300 ms and then resume the video if it was playing. (CON-PEEL)
4. WHEN the user prefers reduced motion THEN the app SHALL cut instantly in both directions, and SHALL still resume the video on return if it was playing. (CON-PEEL)
5. WHEN a right-click, Esc or button press is not valid in the current state THEN the app SHALL ignore it. (CON-PEEL)
7. IF a peel event is malformed (null, unknown type, `tMs` not a finite integer, `tick` or `orbitEnd` without its data, NaN pose) THEN the machine SHALL raise `PEEL_EVENT_INVALID` in every state, before the state is touched. IF the config is malformed (null, NaN pivot, `reducedMotion` not a boolean) THEN `createPeel` SHALL raise `PEEL_CONFIG_INVALID`. (CON-PEEL #27 to #30, #32 to #38)
8. THE peel state SHALL be plain data that survives `structuredClone` and JSON; unset fields are null; the config is copied. (CON-PEEL #31, #39, #40)
6. WHILE peeled, THE app SHALL show unseen surfaces as a dark shadow with a red edge, and a legend "Not observed". (App only)

### R8. Honesty and safety
**User story:** As a judge or auditor, I want proof that nothing was invented.
1. THE app SHALL NOT draw any body, pose or object in an area no camera sees. (CON-OBS)
2. THE app SHALL state that camera views are renders of the scan, and that no footage was invented. (App only)
3. THE system SHALL NOT use face, gait or skin or hair colour. Subjects are `Subject A` and `Subject B`. (Product steering)
4. THE app SHALL present the 3D view as a demonstrative aid and keep the camera name and time with every event. (CON-GAP)
5. THE app SHALL mark the unobserved pin and blind areas by shape or pattern as well as colour. (App only)

### R9. Quality gates
1. THE engine SHALL be pure TypeScript with no Three.js import. (Tech steering)
2. THE golden tests SHALL be written from the contracts, SHALL be frozen, and SHALL include every case in the contracts. (All contracts)
3. THE expected values SHALL come from the contracts or an independent geometry script, never from running the engine. (All contracts)
4. WHEN a file under `engine/` is saved THEN the golden tests SHALL run (`npm run test:golden`). (`.kiro/hooks/golden-tests-on-engine-save.json`)
5. `engine/` SHALL hold engine code only. A script that reads files, such as `smoke.ts`, SHALL live in `scripts/`. (contracts README, fix 3 F20)
6. WHEN a bug is found THEN it SHALL get a `BUGLOG.md` entry and a golden case before it counts as fixed. (BUGLOG.md)

## Traceability

| Requirement | Contract | Test file (planned) |
|---|---|---|
| R1, R2.6 | CON-CAM `contracts/camera-conventions.md` | `tests/golden/camera.test.ts` |
| R2.1 to R2.9 | CON-VIS `contracts/visibility.md` | `tests/golden/visibility.test.ts` |
| R3.1 to R3.5, R3.7 to R3.9 | CON-OBS `contracts/observed-rule.md` | `tests/golden/observed-rule.test.ts` |
| R3.3, R3.4 (drawing) | none (app only) | browser check in `reports/` |
| R3.6 | CON-OBS, CON-GAP, CON-RUN | `observed-rule.test.ts`, `gap-detector.test.ts`, `run-scenario.test.ts` |
| R4.1 to R4.6, R4.8 to R4.11 | CON-GAP `contracts/gap-detector.md` | `tests/golden/gap-detector.test.ts` |
| R4.7, R4.9 (wording) | none (app only) | browser check in `reports/` |
| R5.1 to R5.3, R5.5 to R5.11 | CON-COV `contracts/coverage-grid.md` | `tests/golden/coverage-grid.test.ts` |
| R5.4 | none (app only) | browser check in `reports/` |
| R6.1, R6.2 | CON-SCALE `contracts/scale-guard.md` | `tests/golden/scale-guard.test.ts` |
| R6.3 to R6.5 | none (app only) | browser check in `reports/` |
| R6b.1 to R6b.9 | CON-RUN `contracts/run-scenario.md` | `tests/golden/run-scenario.test.ts` |
| R7.1 to R7.5, R7.7, R7.8 | CON-PEEL `contracts/peel-state-machine.md` | `tests/golden/peel-state-machine.test.ts` |
| R7.6 | none (app only) | browser check in `reports/` |
| R8.1 | CON-OBS | `tests/golden/observed-rule.test.ts` |
| R8.2, R8.3, R8.5 | none (app and product steering) | review in `reports/` |
| R8.4 | CON-GAP | `tests/golden/gap-detector.test.ts` |
| R9.1 to R9.4 | all | hook plus `reports/test-report.md` |
| R9.5 | contracts README | `scripts/smoke.ts` (not a test) |
| R9.6 | `BUGLOG.md` | `BUGLOG.md` entries and their golden cases |

## Out of scope (parked)
Mode 3 two-person rule, mode 4 sightlines, DORI px/m, Honesty Score, lens distortion, a real GPU splat.
