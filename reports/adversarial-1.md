# Adversarial review 1: engine and golden tests

Date: 2026-12-03. Reviewer wrote none of this code. Nothing in `engine/`, `tests/golden/`, `contracts/`, `data/`, `app/` was edited.
Evidence: `reports/test-report.md` (full test output + file hashes), `reports/probes/probe1.ts`, `probe2.ts`, `probe3.ts` and their `*.out.txt`.
Run a probe: `node_modules\.bin\tsx.cmd reports\probes\probe1.ts` (from the project root).

## Verdict

- `npm run test:golden`: 8 files, 208 passed, 4 todo, 0 failed. `tsc --noEmit`: clean.
- The engine matches the contracts where the contracts have numbers. It breaks on input the contracts do not cover, and in 4 places the contract itself leads to a wrong or silent result.
- 4 BLOCKERS, 17 MINOR. Fix the blockers before the app is wired to `runScenario` / `computeCoverage`.

## What held up (so you know what was tried)

| Check | Result |
|---|---|
| Differential fuzz, `pointState` vs a 40 000-sample brute force, boxes and a rotated leaf on a 0.25 m grid (many exact edge, corner and face hits) | 1104 SEEN/BLOCKED comparisons, 0 differences (`probe2.ts` C) |
| Independent re-run of the real data (own camera maths, own box test, contract rules) for all 287 subject frames | 0 differences in `observed` and `groupsSeen`. Same 2 events with the same start and end: subject_a `BLIND_SPOT_GAP` 7900 to 11600, subject_b `SUBJECT_UNOBSERVED` 21400 to 24800 (`probe2.ts` D) |
| `summarise(seen,total)` vs exact rational half-up, every `total` 1..400 and every `seen` | 0 mismatches (`probe2.ts`/`probe1.ts` P8) |
| Scale guard first | `runScenario` with wrong basis, missing or undefined scenario/scene: `SCALE_MISMATCH` / `SCALE_MISSING` before anything else. NaN camera plus a scale mismatch gives the scale code. |
| Hands inside the wardrobe door leaf, door at 0 and at 100 deg | `INSIDE wardrobe_door`, hands group unseen, in `pointState` and `observe` |
| Camera on a wall or box face, point == camera, point 1e-10 / 1e-8 outside the shell | as the contracts say (SEEN, OUT_OF_FRAME, SEEN, OUTSIDE_SHELL) |
| Honesty on the smoke run | No frame is `observed` when fewer than 2 groups are seen by my own geometry. Every pin equals the `floorPos` of the last observed frame, never the unseen true position (0 violations). Frames with `observed` true have `pin` null. |
| Engine purity | No `three`, `react`, DOM, `Math.random`, `Date`. Only `engine/smoke.ts` imports `node:fs` (F20). |
| Error codes on bad input | Cameras, proxies, points, subjects, scale refs, keyframes, `hz`, `t`: all gave contract codes. Never "not visible" or 0 %. Exceptions are in F8, F12, F13, F14. |

## Test audit (task 2)

**Were the tests tuned to the engine? No evidence of it. Not provable either.**

For:
- Every expected number I compared (CON-CAM 1 to 22, CON-VIS 1 to 47, CON-OBS 1 to 10, 15 to 23, CON-GAP 1 to 37, CON-COV 1 to 22, CON-SCALE 1 to 19, CON-PEEL 1 to 26, CON-RUN 1 to 12, L1 to L3) equals the contract number or a number from `tests/golden/_derive/derive.py`. Numbers the contract does not print (CON-PEEL #2 and #5 positions) come from `derive.py`, an independent Python script with its own maths. I re-derived CON-PEEL #2 (a = 19.25: x 5.1421, z -0.1937) and CON-COV #2/#3 columns by hand against the contract table. They agree.
- `derive.py` (20:52:40) is older than every engine file (first engine file `errors.ts` 20:53:08).
- `_api.ts` lists the assumed names at the top, and `reports/golden-derivations.md` repeats them as "engine worker: match these". The engine did match them: `visibility.ts` accepts three argument orders for `pointState`/`seenBy`, and exports `buildProxies` as an alias of `poseOccluders`. The engine bent to the tests, not the other way round.
- Coverage of contract cases is complete except the 4 todo (F2).

Against / not provable:
- There is no git repository. All mtimes sit in one 5-minute window (20:52:40 to 20:57:50) and are interleaved. `_api.ts` (20:53:14) is 6 s newer than the first engine file. Engine files `camera.ts`, `visibility.ts`, `observed.ts`, `coverage.ts` are newer than their test files (by 3:54, 3:17, 3:01, 1:57). Test files `gap-detector`, `peel`, `scale`, `run-scenario` are newer than their engine files. I cannot tell who edited what after the first write.
- `visibility.test.ts` #33 reads `p.pos ?? p.pivot`. The contract says the pose returns `pos`. The fallback hides an API choice. It does not change an expected number.
- `run-scenario.test.ts` #3 counts reads of `scene.cameras` only. An engine that read `scene.shell` or the proxies before the guard would still pass.

Action: put the repo under git now, commit `tests/golden/` as the frozen baseline, and use the SHA-256 list in `reports/test-report.md` until then.

Cases the contracts state but no golden test checks: CON-VIS `maxRange` default 20; `seenBy` order for ids "cam10" and "cam2" (only `lastObservedCam` is tested); `INSIDE` with two overlapping proxies picks the smallest id; interpolation of `pos` (only `rotYDeg` is tested); CON-OBS "no cameras" and "2 hands, one inside a proxy"; CON-COV "camera outside the shell on every call, never clamped"; README error order beyond CON-VIS #45/#46 and CON-CAM #22. Proposed cases are under F5, F6, F16 and in the table at the end.

---

## BLOCKERS

### F1 BLOCKER: any `hz` whose period is not a whole number of ms loses events (30 Hz) or rejects all data (15, 24, 60 Hz)
- Input: `hz` 30, 60 frames at `t = k/30` of a subject that no camera ever sees (tiny CON-RUN scene, subject at z 0.04). Probe `probe2.ts` A.
- Rule that causes it: CON-RUN step 2 `dtMs = round(1000/hz)` = 33, step 3 "a larger step starts a new span, a smaller step is `SAMPLES_INVALID`". Frame times round to 0, 33, 67, 100, ... so steps alternate 33 / 34 / 33. Every 34 ms step is "larger" and starts a new span.
- Expected (contract CON-GAP "Purpose" and CON-RUN #8 by analogy): a subject unseen for 2000 ms gives one `BLIND_SPOT_GAP` and one `SUBJECT_UNOBSERVED`.
- Actual:
  - hz 30: 21 spans of 2 or 3 frames, `events: []`. No error. A 2-second blind spot is reported as nothing.
  - hz 24 (step 41 < 42), 15 (66 < 67), 60 (16 < 17): `SAMPLES_INVALID`.
  - hz 10 and 25 work (period is a whole ms count).
- The current data is 10 Hz, so the demo is not hit today. A re-exported scenario at the usual CCTV rate of 25 or 30 fps is.
- Fix is a contract change (not mine to make): compare steps with `|step - 1000/hz| < 1` (or compute `tMs` once and compare against the unrounded period), and give `detectEvents` the unrounded `dtMs` or accept a ±1 ms step. Needs a ruling.
- Proposed golden **CON-RUN #13**: tiny scene, `hz` 30, 60 frames `t = k/30`, subject S2 (never observed). Expected: 1 span of 60 frames; exactly 2 events (`BLIND_SPOT_GAP`, `SUBJECT_UNOBSERVED`), each `startMs` 0, `durationMs` between 1967 and 2034, `openEnded` true, `occluderId` "NO_COVERAGE". Same for `hz` 24, 15, 60 (no `SAMPLES_INVALID`).

### F2 BLOCKER: CHANGELOG says CON-OBS #11 to #14 were fixed; `observed-rule.md` was not changed
- `contracts/CHANGELOG.md` section "Fix 2" says cases 11/12 now give distance 1.4142 and 2.1360, and 13/14 now give hand offsets. It points to `reports/contract-fix-2.md`.
- `contracts/observed-rule.md` (mtime 20:45:12, older than the CHANGELOG 20:50:03) still has distance 3.0 in cases 11 to 14 with hands 2.0 and 2.0/2.5 from the camera. A mean of two points cannot be farther than both. `reports/contract-fix-2.md` does not exist.
- Result: the acceptance bar (CHANGELOG) says done, the contract is unchanged, and `observed-rule.test.ts` has 4 `test.todo`. The per-camera tie rules (left hand first, nearer hand wins, any SEEN wins, OUT_OF_FRAME) are untested.
- The engine already supports a direct test: `summariseCamera(camId, points[{state, blockerId, distance}], meanDistance)` gives the contract result for my probes P6h/P6i/P6j: tie → `door`; INSIDE `cart` (2.0) beats BLOCKED `door` (2.5); OUT_OF_FRAME + OUTSIDE_SHELL → OUT_OF_FRAME.
- Proposed goldens (after the contract is corrected; numbers only if the contract author supplies consistent offsets):
  - **CON-OBS #11** `[{BLOCKED,door,2.0},{BLOCKED,cart,2.0}]` → `{state:BLOCKED, blockerId:"door"}`.
  - **CON-OBS #12** `[{BLOCKED,door,2.5},{INSIDE,cart,2.0}]` → `{state:INSIDE, blockerId:"cart"}`.
  - **CON-OBS #13** `[{SEEN},{BLOCKED,door,2.0}]` → `{state:SEEN, blockerId:null}`.
  - **CON-OBS #14** `[{OUT_OF_FRAME},{OUTSIDE_SHELL}]` → `{state:OUT_OF_FRAME, blockerId:null}`.
  - `summariseCamera` is exported but not in `_api.ts`; the test writer must add it.

### F3 BLOCKER (honesty): `runScenario` output cannot tell the app which body parts to draw
- Contract CON-OBS: "draw only the parts of groups that are seen". Product rule: never draw hands no camera saw.
- CON-RUN output frame is `{tMs, observed, groupsSeen, pin}`. With `groupsSeen` 2 the app cannot tell if the unseen group is hands, torso or head. `observe()` also gives `hands.seen` only as "at least one hand": with one hand seen and one hand blocked (probe P6g) the result is `hands {seen:true, cameras:["A"]}` and says nothing about which hand. An app that draws both hands then draws a hand no camera saw.
- Expected: per frame `head.seen`, `torso.seen`, and a seen flag per hand (`handsSeen:[bool,bool]`). Actual: not present.
- Same risk in the event pin: `worldPin` of a `BLIND_SPOT_GAP` is the mean of both hands at the last sample with `handsSeen` true (CON-GAP #13). If only one hand was seen then, the pin includes the unseen hand's position. (Not checked on the real data.)
- Proposed golden **CON-RUN #14**: tiny scene, one frame, hands (1.9, 1.0, 2) SEEN and (2.1, 0.5, 2) BLOCKED. Expected frame: `observed` true, `groupsSeen` 3, `head.seen` true, `torso.seen` true, per-hand seen `[true,false]`. Proposed **CON-GAP #38**: last seen sample has only the left hand seen → `worldPin` is the left hand position, not the mean (needs a contract ruling).

### F4 BLOCKER: malformed `holes` are ignored, so the coverage percentage is silently wrong
- Input (`probe1.ts` P7a to P7c): `computeCoverage(room 1x1, [], rect, [[0,0,NaN,0.5]])`, also `[[0.5,0.5,0,0]]` (min above max) and `[[0,0,0.5]]` (3 numbers).
- Expected: an error (shape error; the contract has no code for it, propose `FLOOR_NOT_RECT` or a new `HOLE_INVALID`). The user intent is a 4-point hole, `total` 12.
- Actual: `excludedHole 0`, `total 16`, `mutualBlindAreaM2` 1.00 instead of 0.75. No error. `holes: 'x'` gives a bare `TypeError` (no code).
- Proposed golden **CON-COV #23**: room 1x1, `holes [[0,0,NaN,0.5]]` → shape error code (new). **#24**: `holes [[0.5,0.5,0,0]]` → same. **#25**: `holes [[0,0,0.5]]` → same.

---

## MINOR

### F5 MINOR: ray test and "inside" test use different tolerances
- `segmentEntry` keeps a hit when the overlap is longer than EPS along the ray. `strictlyInside` needs depth more than EPS. A ray 5e-10 inside a box face and almost parallel to it is BLOCKED; the same ray exactly parallel is SEEN (probe P1d vs P1f). CON-VIS says "strict interior" is more than EPS inside.
- Input: camera (2.5 - 5e-10, 2, 0) yaw 180, point (2.5 - 4e-10, 0.5, 2), proxies `cab`, `cab2` (CON-VIS #19 variant). Expected SEEN. Actual BLOCKED `cab`.
- Proposed golden **CON-VIS #48**: that input → SEEN, blocker null. Fix idea: test against the box shrunk by EPS.

### F6 MINOR: errors in a different order than the README says
- README order: shape errors (incl. `SUBJECT_INVALID`) before placement errors (`CAMERA_OUTSIDE_SHELL`). `observe()` and `runScenario()` check placement first.
- Input: camera at (2,3,0) (outside the shell) and frame `{handsWorld: []}`. Expected `SUBJECT_INVALID`. Actual `CAMERA_OUTSIDE_SHELL` (probe P6b, P3w).
- Proposed golden **CON-OBS #24**: that input → `SUBJECT_INVALID`. **CON-RUN #15**: scene camera outside the shell and a frame with `floorPos` NaN → `SUBJECT_INVALID`.

### F7 MINOR: a blocked sample with no blocker is reported as "outside every camera's view"
- Input: `detectEvents` samples with `state:"BLOCKED", blockerId:null`, or `state:"blocked"` (typo). Actual: `occluderId` "NO_COVERAGE" (probe P5c, P5d). The UI wording for `NO_COVERAGE` is "outside every camera's view, never hidden by an object", so a blocked sample is mislabelled.
- Expected: `SAMPLES_INVALID` (state not one of the four names, or BLOCKED/INSIDE without `blockerId`).
- Proposed golden **CON-GAP #38/#39** (after F3 numbering is settled): those two inputs → `SAMPLES_INVALID`.

### F8 MINOR: gap and pin functions throw bare `TypeError` or accept bad values
- `detectEvents([...], null)`, a `null` entry in `handsPerCamera`: `TypeError`, no code (P5a, P5b). `distance` NaN is accepted (P5e).
- `pinPositions` has no validation: `floorPos` NaN gives a NaN pin; `observed:'false'` (string) counts as observed; `null` series is a `TypeError` (P5m to P5o). (`runScenario` validates first, so only direct callers are hit.)
- Proposed golden **CON-GAP #40**: entry `null` → `SAMPLES_INVALID`. **CON-OBS #25**: `pinPositions([{observed:true, floorPos:[NaN,0,0]}, ...])` → `SUBJECT_INVALID`.

### F9 MINOR: coverage heights can lie outside the shell, and the result is "blind" instead of an error
- Input: shell max y 1.0, no cameras vs a camera at (0.5,0.9,0.5) looking down (P7e, P7f). The hand plane y 1.05 is above the shell. Every hand point is `OUTSIDE_SHELL`, counts as unseen: `hand.total 16, seen 0, mutualBlindPct 100`.
- Expected: an error (heights outside the shell), or a contract rule that says so. Actual: a confident 100 % blind.
- Proposed golden **CON-COV #26**: shell (0,0,0)-(1,1.0,1), rect 0..1 by 0..1, one camera → error (new code, or `FLOOR_RECT_OUTSIDE_SHELL`).

### F10 MINOR: `summarise` accepts impossible inputs
- `summarise(5,3)` gives 166.7 % and area -0.12; `summarise(-1,3)` gives -33.3 %; `summarise(NaN,3)` gives NaN (null in JSON) (P7j to P7l). Only `total` 0 is checked.
- Expected: an error for `seen` not an integer in 0..total.
- Proposed golden **CON-COV #27**: `summarise(5,3)` → error; `summarise(1.5,3)` → error (engine gives 50.0 %).

### F11 MINOR: `walkableFloor.outer` accepts a self-crossing polygon
- `[[0,0],[1,1],[1,0],[0,1]]` (a bowtie with the 4 corners of a square) is accepted as a rectangle (P7r). CON-COV: "any other polygon: `FLOOR_NOT_RECT`".
- Proposed golden **CON-COV #28**: that input → `FLOOR_NOT_RECT`.

### F12 MINOR: loaders throw `TypeError` and give wrong codes on bad files
- `loadScene(null)`, `loadScenario(null)`, `cameras: "x"`: `TypeError`, no code (P4a, P4c, P4d).
- `loadScene({})` has no shell; `runScenario` then says `PROXY_INVALID: shell box`. The code names proxies, not the shell (P4g).
- `loadScenario` returns the same keyframe objects as the JSON; changing the loaded scenario changes the source object (probe2 B5). A shared object bit me during review (a probe changed the next probe's input).
- Proposed golden **CON-RUN #L4**: `loadScene({})` then `runScenario` → a shell error code (new or `PROXY_INVALID` stated in the contract). **CON-RUN #L5**: `loadScene(null)` → coded error.

### F13 MINOR: peel machine does not guard its input
- `tMs` NaN or missing: `contextmenu` with NaN starts PEELING that never finishes (`elapsed` NaN, every later tick stays PEELING, pose has NaN) (P9f to P9h). A `tick` without `tMs` returns a NaN pose. Float `tMs` 1000.5 is accepted (contract says integer ms).
- Unknown event type: `step` returns `undefined` (P9d). `event` null or `orbitEnd` with no pose: `TypeError` (P9e, P9j). `orbitEnd` with NaN position is stored, and the later return pose is NaN (P9k).
- `createPeel(null)` and a NaN pivot raise `PIVOT_OFF_AXIS` (P9a, P9b): wrong code for a config-shape error.
- Expected: a coded error for every one of these. Contract has no code. Propose `PEEL_EVENT_INVALID` and `PEEL_CONFIG_INVALID`.
- Proposed golden **CON-PEEL #27**: `step(locked, {type:"tick", tMs:NaN})` → `PEEL_EVENT_INVALID`. **#28**: `{type:"foo", tMs:1}` → same. **#29**: `orbitEnd` with NaN position in FREE → same. **#30**: `tMs` 1000.5 → same.

### F14 MINOR: peel state is not a plain value
- The contract says `state = {name, startMs, startPose, wasPlaying, freePose}`. The engine hides `config` in a non-enumerable property. `JSON.parse(JSON.stringify(state))`, `{...state}` and `structuredClone(state)` all lose it, and the next `step` throws `TypeError: Cannot read properties of undefined (reading 'lockedPose')` (P9l to P9n). Redux, React state libraries and `structuredClone` hit this.
- `createPeel(cfg)` keeps a reference to `cfg`: changing `cfg.reducedMotion` afterwards changes behaviour (P9t). `reducedMotion: "false"` (string) counts as true (P9q).
- Proposed golden **CON-PEEL #31**: `step(structuredClone(state), tick)` gives the same result as `step(state, tick)`.

### F15 MINOR: occluder pose edge cases
- `occluderPose` with a shell occluder that has no `pivot` and no scenario occluder returns `{rotYDeg:0}` with no `pos` (probe3). `tMs` NaN returns NaN pose. Furniture id equal to an occluder id is accepted (`runScenario` checks duplicates inside each list only) (probe3).
- Proposed golden **CON-VIS #49**: shell occluder with no pivot, no scenario → `OCCLUDER_INVALID`. **#50**: furniture `wardrobe_door` and occluder `wardrobe_door` → `PROXY_INVALID`.

### F16 MINOR: subjects can vanish or merge without a trace
- A frame whose `floorPos` is outside the shell is dropped and the output says nothing about it. A real frame at `y = -0.03` (the scene README says the cloud floor was at -0.03 and lifted to 0) is outside the shell (min y 0) and is dropped (P3u). A whole subject outside the shell gives `spans: []`.
- Duplicate subject ids are accepted (P3s); a missing subject id gives events with `subjectId` undefined (P3r).
- Expected: the output lists the dropped time ranges (so the UI can say "not in the room"), duplicate or missing ids give `SUBJECT_INVALID`.
- Proposed golden **CON-RUN #16**: two subjects with id "S" → `SUBJECT_INVALID`. **#17**: subject without id → `SUBJECT_INVALID`. **#18**: frame at y -0.03 inside the x/z bounds: contract ruling needed (drop vs tolerance).

### F17 MINOR: `loadScenario`/`runScenario` accept NaN and `Infinity` times through the pose path
- `poseAt` with `tMs` NaN returns `rotYDeg` NaN (probe3). `runScenario` rounds `t` first, so it is only reachable by direct callers. Same class as F13. Covered by CON-VIS #51: `occluderPose(..., NaN)` → `OCCLUDER_INVALID` (new rule: `tMs` must be a finite integer).

### F18 MINOR: attribution tie uses exact float equality
- `gaps.ts` `attribution()` breaks distance ties by `camId` only when `distance` is `===`. Distances come from `Math.hypot`, so a geometric tie differing by 1 ulp is decided by distance, not by `camId`. The contract (CON-GAP #15) tests only typed-in distances.
- Proposed golden **CON-GAP #41**: distances 2.0 and 2.0000000000000004 → "door" (camId A) if the contract rounds to EPS, else "cart". Needs a ruling: say "equal within EPS".

### F19 MINOR: smoke events (task 4) are honest, with two notes
- Subject A: 191 of 191 frames `observed`, one `BLIND_SPOT_GAP` 7.9 to 11.6 s blocked by `wardrobe` (not by the door). Head and torso seen by CAM 02, hands unseen. A mannequin without hands is correct. Subject B: 62 of 96 frames observed; frames 21.4 to 24.8 s are not observed, `NO_COVERAGE`, pin at the last observed position (1.88, 0.00, 0.38). No frame in the 287 was drawn as seen while my own geometry says it was not.
- Note 1: the first event's blocker is `wardrobe`, the body, not `wardrobe_door`. The scenario README describes the door as the cause. The README times are claims (contracts say so); my independent run gives the same start and end as the engine, so the engine is not wrong, the README is.
- Note 2: `reports/engine-smoke.md` says "Engine output only. Not checked against an independent geometry script". `probe2.ts` D is that check; it agrees.

### F20 MINOR: `engine/smoke.ts` lives in `engine/` and imports `node:fs`
- Rule: `engine/` is pure TypeScript with no DOM. `node:fs` is not DOM, but a Vite build that globs `engine/**` or a tsconfig `lib` without Node types would fail, and it blurs the folder rule. It is not exported from `index.ts`.
- Move it to `scripts/` (needs a person, since `engine/` belongs to the engine worker).

### F21 MINOR: `CON-VIS` accepts a proxy that has both `min/max` and `localMin/pivot`
- Treated silently as oriented (probe P1v). Expected `PROXY_INVALID`. Proposed golden **CON-VIS #52**.

---

## Proposed new golden cases (summary)

All must be written by the test worker (not the engine worker) from the contract text, after a person rules on the contract gaps marked "needs a ruling". None of these may take its expected value from running the engine.

| Contract | Case | Input | Expected | Finding |
|---|---|---|---|---|
| CON-RUN | #13 | tiny scene, `hz` 30 (also 24, 15, 60), 60 frames `t=k/30`, subject never observed | 1 span of 60 frames; 2 events, `durationMs` 1967 to 2034, `openEnded` true, `NO_COVERAGE`; no `SAMPLES_INVALID` | F1 |
| CON-OBS | #11 to #14 | `summariseCamera` with injected points (see F2) | tie → door; INSIDE cart; SEEN wins; OUT_OF_FRAME | F2 |
| CON-RUN | #14 | one hand SEEN, one BLOCKED | per-hand flags `[true,false]`, head and torso flags | F3 |
| CON-GAP | #38 | last seen sample has one hand seen | pin at that hand only | F3 |
| CON-COV | #23 to #25 | holes with NaN, min above max, 3 numbers | shape error | F4 |
| CON-VIS | #48 | camera x = 2.5 - 5e-10, point x = 2.5 - 4e-10 | SEEN | F5 |
| CON-OBS | #24 | camera outside shell + `handsWorld: []` | `SUBJECT_INVALID` | F6 |
| CON-RUN | #15 | scene camera outside shell + NaN `floorPos` | `SUBJECT_INVALID` | F6 |
| CON-GAP | #39, #40 | BLOCKED with null blockerId; state "blocked"; `null` entry | `SAMPLES_INVALID` | F7, F8 |
| CON-OBS | #25 | `pinPositions` with NaN `floorPos` | `SUBJECT_INVALID` | F8 |
| CON-COV | #26 | shell max y 1.0 | error | F9 |
| CON-COV | #27 | `summarise(5,3)`, `summarise(1.5,3)` | error | F10 |
| CON-COV | #28 | bowtie `outer` | `FLOOR_NOT_RECT` | F11 |
| CON-RUN | #L4, #L5 | `loadScene({})`; `loadScene(null)` | coded errors | F12 |
| CON-PEEL | #27 to #30 | NaN `tMs`; unknown event; NaN `orbitEnd`; `tMs` 1000.5 | `PEEL_EVENT_INVALID` (new) | F13 |
| CON-PEEL | #31 | `step(structuredClone(state), tick)` | equals `step(state, tick)` | F14 |
| CON-VIS | #49 to #52 | occluder without pivot; id clash; proxy with both shapes; `occluderPose(NaN)` | `OCCLUDER_INVALID` / `PROXY_INVALID` | F15, F17, F21 |
| CON-RUN | #16 to #18 | duplicate subject id; missing id; frame at y -0.03 | `SUBJECT_INVALID`; ruling | F16 |
| CON-GAP | #41 | distance tie within 1 ulp | needs a ruling (EPS tie) | F18 |
| CON-VIS | #53 to #56 | `maxRange` default 20 (point at 20.0 SEEN, 20.1 OUT_OF_FRAME); `seenBy` "cam10" before "cam2"; INSIDE two overlapping proxies → smallest id; `pos` interpolation | as the contract text | test gaps |

## Not checked

- No browser or app code (no `app/` yet). Peel pose maths was checked only against contract cases 1 to 26, not fuzzed.
- Differential fuzz covers `pointState` only (axis-aligned boxes and one leaf at 0, 30, 45, 90 deg, quarter-metre grid). Not fuzzed: `observe`, `computeCoverage` on random rooms.
- The 5 cm scene README numbers were not compared (contract says they are not an oracle).
- The dev server and the app were not started (memory).
