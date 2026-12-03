# Engine fix 3

Engine changed to the contract-fix-3 rules. Worked from `contracts/`. `tests/golden/`, `contracts/`, `data/`, `app/` not touched.

## What changed (finding -> file)
| Finding | Change |
|---|---|
| F1 | `engine/run.ts`: `dtMs = 1000/hz` unrounded; a step with `step - dt >= 1` starts a span, `<= -1` is `SAMPLES_INVALID`. `engine/gaps.ts`: fractional `dtMs`, step valid when `abs(step - dt) < 1`, `durationMs = n x dtMs`, `>= 400 - EPS`, open-ended `endMs = start + duration`, closed run `endMs` = next sample time. |
| F3 | `observed.ts`: `handsSeen[]`, `handsWorld`. `run.ts` frames: `head.seen`, `torso.seen`, `handsSeen`. `gaps.ts`: gap pin = mean of the hands seen at the last seen sample (`handsWorld` + `handsSeenEach`), else `handsMean`. |
| F4, F9, F10, F11 | `coverage.ts`: `HOLE_INVALID`, `HEIGHT_OUTSIDE_SHELL`, `SUMMARY_INVALID` (total 0 stays `GRID_EMPTY`, checked first), bowtie / all four edges axis-parallel -> `FLOOR_NOT_RECT`. |
| F5 | `visibility.ts`: rays use the box shrunk by EPS (same as the INSIDE test). |
| F6 | Shape before placement: `validateWorld(..., moreShape)` hook; `observe` checks the subject in it; `runScenario` does subjects, `hz` and times before any placement; coverage checks holes before placement. |
| F7, F8 | `gaps.ts`: entry/state/blockerId/distance/camId/options checks -> `SAMPLES_INVALID`; `observed.ts` `computePins` input check -> `SUBJECT_INVALID`. |
| F12 | `SHELL_INVALID` (`validateShell`); loaders return deep copies and throw coded errors (`loadScene(null)` `SHELL_INVALID`, `loadScenario(null)` `SAMPLES_INVALID`, bad lists -> `CAMERA_INVALID`/`PROXY_INVALID`/`OCCLUDER_INVALID`/`SUBJECT_INVALID`). |
| F13, F14 | `peel.ts`: `PEEL_CONFIG_INVALID`, `PEEL_EVENT_INVALID` (checked in every state before the state is touched); state is plain data with an enumerable, copied `config`; keys `name,startMs,startPose,wasPlaying,freePose,config`. |
| F15, F17, F21 | `visibility.ts`: shell occluder without a usable pivot and furniture/occluder id clash -> `OCCLUDER_INVALID` / `PROXY_INVALID`; `tMs` not a finite integer -> `OCCLUDER_INVALID`; proxy with both box forms -> `PROXY_INVALID`. |
| F16 | `run.ts`: subject `id` non-empty, unique, frame `t` finite -> `SUBJECT_INVALID`; `outsideRoom` per subject. |
| F18 | Ties are "equal within EPS", then id/camId: `gaps.ts` attribution, `observed.ts` per-camera summary, `visibility.ts` first-entered blocker. |
| F20 | `engine/smoke.ts` moved to `scripts/smoke.ts` (imports fixed). Also edited: `package.json` smoke script path, `tsconfig.json` include `scripts/**/*.ts`. |

## Judgement calls (check)
- `handsSeenEach` without `handsWorld`, or with a different length, is `SAMPLES_INVALID`. `handsWorld` alone is ignored.
- `outsideRoom` ranges break where a time stretch is missing between two left-out frames (`endMs` = last left-out `tMs` + `dtMs`, fractional when `dtMs` is).
- The step check (`<= -1` is `SAMPLES_INVALID`) now applies between every pair of consecutive frames, not only kept ones.
- Frame `t` not finite is `SUBJECT_INVALID` (contract CON-RUN rule 2); it was `SAMPLES_INVALID`.
- `hz` above 1000 is still `SAMPLES_INVALID` (shortcut kept).
- Shell occluder pivot is only required where the pose falls back on it.

## Tests
Baseline tests and the new fix-3 tests (commits 40a112d, 9b72aef) all ran. None failed. No test was edited. No old test failed because of a fix-3 rule.

### `npx tsc --noEmit`
```
(no output, exit code 0)
```

### `npm run test:golden`
```
 ✓ tests/golden/scale-guard.test.ts (19 tests)
 ✓ tests/golden/camera.test.ts (22 tests)
 ✓ tests/golden/observed-rule.test.ts (30 tests)
 ✓ tests/golden/coverage-grid.test.ts (44 tests)
 ✓ tests/golden/run-scenario.test.ts (37 tests)
 ✓ tests/golden/visibility.test.ts (63 tests)
 ✓ tests/golden/gap-detector.test.ts (55 tests)
 ✓ tests/golden/peel-state-machine.test.ts (41 tests)

 Test Files  8 passed (8)
      Tests  311 passed (311)
```

## Smoke run on the real data (`npx tsx scripts/smoke.ts`)
Run time 10 ms. Subject A: 1 span, 191 frames. Subject B: 1 span, 96 frames. Same two events as before fix 3.

| Subject | Type | Start | End | Duration | Blocker | Last seen by | Last seen at | Pin (last seen position) | Open ended |
|---|---|---|---|---|---|---|---|---|---|
| Subject A | BLIND_SPOT_GAP | 7.9 s | 11.6 s | 3.7 s | wardrobe | CAM 02 - far corner | 7.8 s | (1.33, 1.02, 2.59) m | false |
| Subject B | SUBJECT_UNOBSERVED | 21.4 s | 24.8 s | 3.4 s | NO_COVERAGE | CAM 01 - door corner | 21.3 s | (1.88, 0.00, 0.38) m | false |

Subject A: 191/191 frames observed. Subject B: 62/96 frames observed. Coverage door closed: floor 100 %, hand 92.9 %. `reports/engine-smoke.md` was rewritten by the script.

## Not done / risks
- `app/` uses the engine output: new frame fields are additive; `runScenario` subjects gain `outsideRoom`. Peel state `config` is now enumerable. `app/` was not rechecked.
- `.kiro/specs` not updated (contract worker's).
- Fuzzing of `observe` and `computeCoverage` still not done.
