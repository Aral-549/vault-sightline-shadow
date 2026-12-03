# Golden fix-3 report

Pass: golden tests for contract-fix-3, CON-OBS #11-14, BUGLOG. Written from the contracts only. `engine/` was not read, written or edited. The tests were run once at the end.

## Cases added per file (existing tests untouched, new `describe` blocks appended)
| File | Cases |
|---|---|
| `tests/golden/run-scenario.test.ts` | CON-RUN #13a-13f, #14, #15, #22, #16-#21, #L4-#L10 (22 tests) |
| `tests/golden/gap-detector.test.ts` | CON-GAP #38-#55 (18) |
| `tests/golden/observed-rule.test.ts` | CON-OBS #24-#30 (7); #11-#14 turned from `test.todo` into real tests (4) |
| `tests/golden/coverage-grid.test.ts` | CON-COV #23-#44 (22) |
| `tests/golden/visibility.test.ts` | CON-VIS #48-#63 (16) |
| `tests/golden/peel-state-machine.test.ts` | CON-PEEL #27-#40 (14) |
| `BUGLOG.md` | 19 entries: F1, F2, F3, F4 (blockers) and F5-F18, F21 (minors that got a case). F19 and F20 had no case. |

CON-CAM and CON-SCALE have no fix-3 cases, so no change.

## Derivations
Every expected value is copied from the contract text. Numbers I rechecked with `tests/golden/_derive/derive-golden-fix-3.py` (no engine code; output `peel31 5.1421 -0.1937` and `ok`): the 13a-d durations (60 x 1000/hz = 2000, 2500, 4000, 1000), the 30 Hz sample times and 12 x 33.33 = 400 (CON-GAP #51, #52), the half-up areas 0.19 and 0.94 (CON-COV #35, #38), the peel pose at a = 19.25 (#31), the INSIDE geometry of CON-VIS #58, the range distances 20.0 and 20.1 (#55, #56), and the pin means of CON-GAP #38, #39. Ray cases #48, #49 use `reports/derive-fix-3.py` (blocked/seen at 5e-10 / 5e-9). CON-OBS #11-#14 mean distances are sqrt(2), sqrt(4.5625), 3, 3 from the contract.

## Choices that a person may want to check
- CON-OBS #11-#14 call `E.summariseCamera(camId, [{state, blockerId, distance}], meanDistance)`. That signature comes from `reports/adversarial-1.md` F2, not from a contract. The contract talks about `{pos, state, blockerId}` points. `_api.ts` was not edited (`E` is the whole engine module).
- CON-VIS #51 (furniture id equals occluder id): `buildProxies` takes occluders only, so the test puts a fixed and an oriented proxy with one id into one proxy list for `pointState`. It tests the id rule, not the exact furniture-vs-occluder path.
- CON-VIS #60 goes through `runScenario` (a bad furniture box and a ghost occluder), since `pointState` takes no occluders.
- CON-VIS #52 and #54 call `occluderPose(shellOcc, undefined, tMs)`.
- CON-PEEL #31 compares three runs against the contract values (5.1421, 2, -0.1937, yaw 19.25). #40 uses `toStrictEqual` for the JSON round trip, so an `undefined` field fails.
- CON-RUN #L6 compares the source objects to `structuredClone` copies taken before loading.

## Test run (`npm run test:golden`, run at the end)
```
G�� tests/golden/peel-state-machine.test.ts (41 tests | 14 failed) 31ms
G�� tests/golden/run-scenario.test.ts (37 tests | 19 failed) 39ms
npm.cmd : GĻGĻGĻGĻGĻGĻ Failed Tests 33 GĻGĻGĻGĻGĻGĻGĻ
Test Files  2 failed | 6 passed (8)
Tests  33 failed | 278 passed (311)
Duration  762ms (transform 445ms, setup 0ms, collect 1.33s, tests 142ms, environment 1ms, prepare 1.72s)
```
Failing tests (all new, all expected before the engine fix lands; every one is a fix-3 rule):
```
peel-state-machine.test.ts | CON-PEEL fix 3: event checks | CON-PEEL #27 tick with NaN tMs, state
peel-state-machine.test.ts | CON-PEEL fix 3: event checks | CON-PEEL #28 unknown event type
peel-state-machine.test.ts | CON-PEEL fix 3: event checks | CON-PEEL #29 orbitEnd with a NaN pose
peel-state-machine.test.ts | CON-PEEL fix 3: event checks | CON-PEEL #30 tMs not an integer
peel-state-machine.test.ts | CON-PEEL fix 3: event checks | CON-PEEL #32 null event
peel-state-machine.test.ts | CON-PEEL fix 3: event checks | CON-PEEL #33 tick without tMs
peel-state-machine.test.ts | CON-PEEL fix 3: event checks | CON-PEEL #34 orbitEnd without pose
peel-state-machine.test.ts | CON-PEEL fix 3: event checks | CON-PEEL #35 contextmenu with
peel-state-machine.test.ts | CON-PEEL fix 3: plain-data state | CON-PEEL #31 a cloned state steps
peel-state-machine.test.ts | CON-PEEL fix 3: plain-data state | CON-PEEL #40 the initial state is
peel-state-machine.test.ts | CON-PEEL fix 3: config checks | CON-PEEL #36 createPeel(null)
peel-state-machine.test.ts | CON-PEEL fix 3: config checks | CON-PEEL #37 NaN pivot is a shape
peel-state-machine.test.ts | CON-PEEL fix 3: config checks | CON-PEEL #38 reducedMotion as a string
peel-state-machine.test.ts | CON-PEEL fix 3: config checks | CON-PEEL #39 the machine keeps its
run-scenario.test.ts | CON-RUN fix 3: fractional frame period (F1) | CON-RUN #13a hz 30: one span
run-scenario.test.ts | CON-RUN fix 3: fractional frame period (F1) | CON-RUN #13b hz 24: one span
run-scenario.test.ts | CON-RUN fix 3: fractional frame period (F1) | CON-RUN #13c hz 15: one span
run-scenario.test.ts | CON-RUN fix 3: fractional frame period (F1) | CON-RUN #13d hz 60: one span
run-scenario.test.ts | CON-RUN fix 3: per-hand flags (F3) | CON-RUN #14 left hand seen, right hand
run-scenario.test.ts | CON-RUN fix 3: error order (F6) | CON-RUN #15 subject shape error before
run-scenario.test.ts | CON-RUN fix 3: subjects and the room (F16) | CON-RUN #16 two subjects with
run-scenario.test.ts | CON-RUN fix 3: subjects and the room (F16) | CON-RUN #17 missing, empty or
run-scenario.test.ts | CON-RUN fix 3: subjects and the room (F16) | CON-RUN #18 floorPos y -0.03
run-scenario.test.ts | CON-RUN fix 3: subjects and the room (F16) | CON-RUN #19 floorPos y -5e-10
run-scenario.test.ts | CON-RUN fix 3: subjects and the room (F16) | CON-RUN #20 adjacent outside
run-scenario.test.ts | CON-RUN fix 3: subjects and the room (F16) | CON-RUN #21 a subject always
run-scenario.test.ts | CON-RUN fix 3: loaders (F12) | CON-RUN #L4 loadScene({})
run-scenario.test.ts | CON-RUN fix 3: loaders (F12) | CON-RUN #L5 loadScene(null)
run-scenario.test.ts | CON-RUN fix 3: loaders (F12) | CON-RUN #L6 loaders return deep copies
run-scenario.test.ts | CON-RUN fix 3: loaders (F12) | CON-RUN #L7 cameras is a string
run-scenario.test.ts | CON-RUN fix 3: loaders (F12) | CON-RUN #L8 loadScenario(null)
run-scenario.test.ts | CON-RUN fix 3: loaders (F12) | CON-RUN #L9 subjects is a string
run-scenario.test.ts | CON-RUN fix 3: loaders (F12) | CON-RUN #L10 shell with zero width
```
Counts above are the run at the time of writing. Nothing in the new CON-GAP, CON-OBS, CON-COV and CON-VIS cases failed in that run, and CON-OBS #11-#14 pass. Failures are in CON-PEEL (27-40) and CON-RUN (13a-d, 14, 15, 16-21, L4-L10): engine rules not yet in place. Full output was not kept in the repo.

## Needs a person
- No existing test conflicts with a fix-3 rule that I could see: no existing test compares a whole peel state, and none compares `startMs` to `undefined`. The old tests did not fail in the run.
- `test.todo` CON-OBS #11-#14 were replaced in place (this was ordered in the task; it is the one edit to an existing file).
- BUGLOG statuses are all `open`. A person closes each entry after the engine fix and a green run.
- CON-GAP #54 asserts `SAMPLES_INVALID` for `dtMs` 0, NaN, -5 (contract text, no number). Fine as written.
- Files I did not stage: other chats' changes in `app/` and `engine/` are in the working tree.

