# Engine fix 4

CON-PEEL #41: `step(null|undefined, event)` now throws `PEEL_CONFIG_INVALID`, not a `TypeError`.

Change: `engine/peel.ts`, `step` checks first that `state` is an object with a valid `name` and an object `config`, then checks the event (as the contract rule says). No test, contract, app or BUGLOG edited.

## `npx tsc --noEmit`
```
(no output) exit code 0
```

## `npm run test:golden`
```
 ✓ tests/golden/scale-guard.test.ts (19 tests)
 ✓ tests/golden/camera.test.ts (22 tests)
 ✓ tests/golden/peel-state-machine.test.ts (43 tests)
 ✓ tests/golden/observed-rule.test.ts (30 tests)
 ✓ tests/golden/visibility.test.ts (63 tests)
 ✓ tests/golden/gap-detector.test.ts (55 tests)
 ✓ tests/golden/coverage-grid.test.ts (44 tests)
 ✓ tests/golden/run-scenario.test.ts (38 tests)

 Test Files  8 passed (8)
      Tests  314 passed (314)
```

Not checked: states with a valid name and config but other bad fields (startMs, startPose) are not validated.
