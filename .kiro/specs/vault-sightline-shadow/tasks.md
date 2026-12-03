# Tasks: Vault Sightline Shadow (demo cut)

Order follows the round plan: scene shell, then engine with golden tests, then app views and peel, then planner and UI, then the adversarial test and the demo.
Each task names the requirements and contract it serves. Golden tests are written from contracts by a different pass than the engine code.

- [ ] 1. Scene shell and scale (round 1)
  - [x] 1.1 Room shell, furniture proxies, wardrobe door, cameras, walkable floor in `data/scene/room-shell.json` (done by another worker)
  - [ ] 1.2 Decide scale with one real measurement; update `scaleRef` in the scene
  - [x] 1.3 Scenario in `data/scenario/scenario.json` with a top-level `scaleRef` copied from the scene (done by another worker). Its README beat times are claims, not ground truth.
  - [ ] 1.4 Ground truth for the real scenario from an independent geometry script
    - Ground truth by an independent geometry script, checked by hand on 5 frames
    - _Requirements: R6.1, R9.3_ _Contract: CON-SCALE_

- [ ] 2. Contracts review
  - [ ] 2.1 A reviewer ticks "Reviewed by a human" in each contract (conductor review item)
  - [x] 2.2 Scenario `scaleRef` shape confirmed (same fields as the scene)
  - [x] 2.3 Contract review 1 fixes applied; see `contracts/CHANGELOG.md`
  - [ ] 2.4 Second review of the changed contracts (CON-VIS, CON-GAP, CON-RUN especially)
    - _Requirements: R9.2_

- [ ] 3. Engine and golden tests (round 1 and 2, parallel)
  - [ ] 3.1 Write golden tests from the contracts (a pass separate from the engine)
    - `tests/golden/camera.test.ts`, `visibility.test.ts`, `observed.test.ts`, `gap.test.ts`, `coverage.test.ts`, `scale.test.ts`, `run.test.ts`, `peel.test.ts`
    - _Requirements: R9.2, R9.3_
  - [ ] 3.2 `engine/camera.ts` with the one tolerance EPS = 1e-9 (CON-CAM) _Requirements: R1, R2.6_
  - [ ] 3.2b `engine/run.ts`: `loadScene`, `loadScenario`, `runScenario` (CON-RUN) _Requirements: R6b.1 to R6b.5_
  - [ ] 3.3 `engine/visibility.ts` with oriented boxes and occluder pose (CON-VIS) _Requirements: R2_
  - [ ] 3.4 `engine/observed.ts` (CON-OBS) _Requirements: R3_
  - [ ] 3.5 `engine/gaps.ts`, both event kinds (CON-GAP) _Requirements: R4.1 to R4.6, R4.8 to R4.10_
  - [ ] 3.6 `engine/coverage.ts` (CON-COV) _Requirements: R5.1, R5.2, R5.3, R5.5, R5.6_
  - [ ] 3.7 `engine/scale.ts` and `runScenario` entry point (CON-SCALE) _Requirements: R6.1, R6.2_
  - [ ] 3.8 `engine/peel.ts` (CON-PEEL) _Requirements: R7.1 to R7.5_
  - [ ] 3.9 Install the hook `.kiro/hooks/golden-tests-on-engine-save.json` and check it fires on a save in `engine/` _Requirements: R9.4_
  - [ ] 3.10 Engine imports no Three.js (lint rule or test) _Requirements: R9.1_

- [ ] 4. App scene, views and peel (round 2a)
  - [ ] 4.1 Vite + React + TS app; load scene and scenario; show the scale note _Requirements: R6.4_
  - [ ] 4.2 Render the room (points for looks only) and the shadow look with red edge and "Not observed" legend _Requirements: R7.6_
  - [ ] 4.3 CCTV locked view from a scene camera (CON-CAM) _Requirements: R7.1_
  - [ ] 4.4 Peel and return driven by `engine/peel.ts`; reduced-motion path _Requirements: R7.2 to R7.5_
  - [ ] 4.5 Mannequin (capsule and sphere, built in code) or pin by `observed` _Requirements: R3.3, R3.4, R8.1_
  - [ ] 4.6 Show scale-guard errors in the page _Requirements: R6.3_

- [ ] 5. Planner and UI (round 2c)
  - [ ] 5.1 Timeline scrubber with gap marks, event list, pin in 3D _Requirements: R4.7_
  - [ ] 5.2 Planner: drag cameras, door slider, numbers panel from `engine/coverage.ts` _Requirements: R5.4_
  - [ ] 5.3 Shape plus colour marks for pin and blind areas _Requirements: R8.5_
  - [ ] 5.4 Honesty text: views are renders of the scan, demonstrative aid only _Requirements: R8.2, R8.4_

- [ ] 6. Adversarial test and demo (round 3, a different worker)
  - [ ] 6.1 Adversarial pass against every contract; log bugs in `BUGLOG.md`; add a golden case for each
  - [ ] 6.2 Browser checks for the app-only requirements; screenshots and pasted output in `reports/test-report.md`
  - [ ] 6.3 Demo script for modes 1, 2 and 5 on the real scan; one rehearsal
  - [ ] 6.4 Backup screen recording and an offline `dist` build
  - [ ] 6.5 README honesty section, `KIRO.md` kept true
    - _Requirements: R8.2, R8.3_

## Not in this list (parked)
Mode 3, mode 4, DORI px/m, Honesty Score, splat rendering.
