# Bug Log

Source of every entry: `reports/adversarial-1.md` (found by the adversarial pass, probes in `reports/probes/`). Rulings: `contracts/CHANGELOG.md`, "Fix 3". Regression cases are in `tests/golden/`. Status is **fixed** once the fix and the case pass; a person sets **verified**. Entries B1, M7, M8 come from `reports/adversarial-2.md` and are open.

## 2026-12-03 -- F1: non-integer frame period loses events or rejects data
- **Symptom:** hz 30 loses events (steps of 33 and 34 ms); hz 15, 24, 60 reject all data with `SAMPLES_INVALID`.
- **Root cause:** `dtMs = round(1000/hz)` and exact step equality, so a rounded step differing by 1 ms from the period failed or shortened runs.
- **Stage/module:** CON-RUN span building, CON-GAP run length.
- **Regression case added:** `tests/golden/run-scenario.test.ts` CON-RUN #13a to #13f; `tests/golden/gap-detector.test.ts` CON-GAP #51 to #55.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F2: CON-OBS #11 to #14 had no test (4 `test.todo`)
- **Symptom:** per-camera tie rules (left hand first, nearer hand wins, any SEEN wins, OUT_OF_FRAME) were untested.
- **Root cause:** contract numbers were inconsistent (mean farther than both points); fixed in fix 2, tests never written.
- **Stage/module:** CON-OBS per-camera summary.
- **Regression case added:** `tests/golden/observed-rule.test.ts` CON-OBS #11 to #14 (todo replaced by real tests).
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F3: output cannot tell the app which body parts were seen (honesty)
- **Symptom:** with one hand seen and one blocked, the app only got `hands.seen true` and could draw a hand no camera saw. A gap pin used the mean of both hands.
- **Root cause:** no per-part or per-hand flags in the `observe` and `runScenario` output; the pin used `handsMean`.
- **Stage/module:** CON-OBS output, CON-RUN output, CON-GAP pin.
- **Regression case added:** CON-RUN #14, CON-GAP #38 to #41, CON-OBS #29, #30 (same files as above).
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F4: malformed holes silently ignored
- **Symptom:** `holes` with NaN, min above max, 3 numbers gave `total 16` instead of an error; `"x"` gave a bare `TypeError`.
- **Root cause:** no shape check on `holes`.
- **Stage/module:** CON-COV inputs.
- **Regression case added:** `tests/golden/coverage-grid.test.ts` CON-COV #23 to #26, #41.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F5: ray test and inside test use different tolerances
- **Symptom:** a ray 5e-10 inside a face was BLOCKED; the same ray exactly parallel was SEEN.
- **Root cause:** ray overlap > EPS vs depth > EPS.
- **Stage/module:** CON-VIS ray test.
- **Regression case added:** `tests/golden/visibility.test.ts` CON-VIS #48, #49.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F6: errors reported in a different order than the README
- **Symptom:** placement errors came before shape errors in `observe`, `runScenario`, CON-COV, CON-VIS.
- **Root cause:** checks ran in the wrong order.
- **Stage/module:** CON-OBS, CON-RUN, CON-COV, CON-VIS.
- **Regression case added:** CON-OBS #24, CON-RUN #15, #22, CON-COV #40 to #44, CON-VIS #60, #63.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F7: BLOCKED sample without a blocker reported as NO_COVERAGE
- **Symptom:** `state:"BLOCKED", blockerId:null` or `state:"blocked"` became "outside every camera's view".
- **Root cause:** no validation of entry state and blockerId.
- **Stage/module:** CON-GAP inputs.
- **Regression case added:** `tests/golden/gap-detector.test.ts` CON-GAP #42 to #44.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F8: bare TypeError or bad values accepted in gap and pin functions
- **Symptom:** `null` options or entry gave `TypeError`; NaN distance accepted; `pinPositions` accepted NaN, string `observed`, null.
- **Root cause:** no input validation.
- **Stage/module:** CON-GAP, CON-OBS pin.
- **Regression case added:** CON-GAP #45 to #48; CON-OBS #25 to #27.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F9: heights outside the shell reported as 100 % blind
- **Symptom:** shell top at 1.0 m gave `hand.total 16, seen 0, 100 %` instead of an error.
- **Root cause:** points outside the shell counted as unseen.
- **Stage/module:** CON-COV inputs.
- **Regression case added:** CON-COV #27 to #29, #43, #44.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F10: summarise accepts impossible inputs
- **Symptom:** `summarise(5,3)` gave 166.7 %; `(NaN,3)` gave NaN.
- **Root cause:** only `total` 0 was checked.
- **Stage/module:** CON-COV `summarise`.
- **Regression case added:** CON-COV #30 to #35.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F11: self-crossing floor outline accepted as a rectangle
- **Symptom:** `[[0,0],[1,1],[1,0],[0,1]]` was accepted.
- **Root cause:** the outline check looked at the bounding box, not all 4 edges.
- **Stage/module:** CON-COV / loader floor rectangle.
- **Regression case added:** CON-COV #36, #37.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F12: loaders throw TypeError and give wrong codes; share objects with the source
- **Symptom:** `loadScene(null)`, `cameras:"x"` gave `TypeError`; `loadScene({})` gave `PROXY_INVALID`; loaded keyframes were the source objects.
- **Root cause:** no shape checks, no deep copy.
- **Stage/module:** CON-RUN loaders, CON-VIS shell.
- **Regression case added:** CON-RUN #L4 to #L10; CON-VIS #61 to #63.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F13: peel machine does not guard its input
- **Symptom:** NaN or missing `tMs` gave a PEELING that never ends and NaN poses; unknown event gave `undefined`; null event gave `TypeError`; `createPeel(null)` gave `PIVOT_OFF_AXIS`.
- **Root cause:** no event or config validation.
- **Stage/module:** CON-PEEL.
- **Regression case added:** `tests/golden/peel-state-machine.test.ts` CON-PEEL #27 to #30, #32 to #38.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F14: peel state is not plain data
- **Symptom:** `structuredClone` or JSON round trip of the state lost the config; next `step` threw. `createPeel` kept the caller's config object; `reducedMotion:"false"` counted as true.
- **Root cause:** config hidden in a non-enumerable field, kept by reference.
- **Stage/module:** CON-PEEL.
- **Regression case added:** CON-PEEL #31, #38, #39, #40.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F15: occluder pose and id edge cases
- **Symptom:** shell occluder without `pivot` gave a pose with no `pos`; furniture and occluder with one id accepted.
- **Root cause:** no check.
- **Stage/module:** CON-VIS join rule.
- **Regression case added:** `tests/golden/visibility.test.ts` CON-VIS #50, #51 (#51 is shown through one proxy list; see report).
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F16: subjects vanish or merge without a trace
- **Symptom:** frames outside the shell dropped silently; duplicate or missing subject ids accepted.
- **Root cause:** no `outsideRoom` output, no id check.
- **Stage/module:** CON-RUN.
- **Regression case added:** CON-RUN #16 to #21.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F17: NaN and Infinity times through the pose path
- **Symptom:** `occluderPose` with NaN gave a NaN pose; 1000.5 accepted.
- **Root cause:** no integer check.
- **Stage/module:** CON-VIS pose.
- **Regression case added:** CON-VIS #52, #54.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F18: attribution tie uses exact float equality
- **Symptom:** distances 1 ulp apart decided by distance, not by `camId`.
- **Root cause:** `===` on floats.
- **Stage/module:** CON-GAP attribution.
- **Regression case added:** CON-GAP #49, #50.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- F21: proxy with both box forms accepted
- **Symptom:** a proxy with `min/max` and `localMin/pivot` was treated as oriented.
- **Root cause:** no check.
- **Stage/module:** CON-VIS proxies.
- **Regression case added:** CON-VIS #53.
- **Status:** fixed. Evidence: `reports/adversarial-2.md` section 2 (probe re-run, regression case found, 311/311 golden). A person sets "verified".

## 2026-12-03 -- B1: engine error shown as "No gap of 0.4 s or more." (app, honesty)
- **Symptom:** with `scaleRef.factorApplied` 1.2 the engine throws `SCALE_MISMATCH`, yet the event list reads "No gap of 0.4 s or more." and both chips read "no data at this time".
- **Root cause:** `EngineModel.events()` returns `[]` when `run` is null; `Hud.tsx` `EventList` treats `[]` as "no gap".
- **Stage/module:** app (`engineBridge.ts`, `Hud.tsx`), not engine logic.
- **Regression case added:** none in `tests/golden/` (no contract applies). App check instead: with `runError` set, the event list must not contain the string "No gap" and must say events are not computed (`reports/probes/app2.py` section 4).
- **Status:** open

## 2026-12-03 -- M7: `step(null, event)` throws a bare TypeError
- **Symptom:** `step(null, {type:"tick", tMs:0})` throws `TypeError`.
- **Root cause:** F13 checked event and config but not a missing state.
- **Stage/module:** CON-PEEL `step`.
- **Regression case added:** `tests/golden/peel-state-machine.test.ts` CON-PEEL #41 (null and undefined).
- **Status:** open

## 2026-12-03 -- M8: float noise in event times
- **Symptom:** at 30, 15 and 60 Hz, span `endMs` can be `2000.0000000000002`.
- **Root cause:** `n x dtMs` with an unrounded `dtMs`; the old 0.001 tolerance allowed it.
- **Stage/module:** CON-RUN span and event times.
- **Regression case added:** `tests/golden/run-scenario.test.ts` CON-RUN #13g (within 1e-9 of 2000, finite).
- **Status:** open
