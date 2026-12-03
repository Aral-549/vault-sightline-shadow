# Test report

Date: 2026-12-03 21:05 (+05:30)
Run by: adversarial reviewer (read-only on engine/, tests/golden/, contracts/, data/, app/)
Command: `npm run test:golden` (from the project root; `npm.cmd` was used because PowerShell script policy blocks `npm.ps1`)

## Output (pasted)

```text
> vault-sightline-shadow@0.1.0 test:golden
> vitest run --config vitest.config.ts


 RUN  v2.1.9 C:/Users/h3r0/Downloads/Downloads/Kiroween

 Γ£ô tests/golden/scale-guard.test.ts (19 tests) 5ms
 Γ£ô tests/golden/camera.test.ts (22 tests) 7ms
 Γ£ô tests/golden/observed-rule.test.ts (23 tests | 4 skipped) 8ms
 Γ£ô tests/golden/peel-state-machine.test.ts (27 tests) 10ms
 Γ£ô tests/golden/gap-detector.test.ts (37 tests) 12ms
 Γ£ô tests/golden/visibility.test.ts (47 tests) 12ms
 Γ£ô tests/golden/coverage-grid.test.ts (22 tests) 13ms
 Γ£ô tests/golden/run-scenario.test.ts (15 tests) 16ms

 Test Files  8 passed (8)
      Tests  208 passed | 4 todo (212)
   Start at  21:05:22
   Duration  870ms (transform 412ms, setup 0ms, collect 1.35s, tests 83ms, environment 1ms, prepare 2.50s)
```

## Notes
- 4 `test.todo` are CON-OBS #11 to #14 (contract numbers inconsistent, see adversarial-1.md F9). They are not failures and not passes.
- `npm run typecheck` (tsc --noEmit): no errors.
- Passing 208 tests only shows the engine agrees with the tests. See `reports/adversarial-1.md` for what the tests do not cover.

## SHA-256 of the golden files at review time (freeze check)
(There is no git repository, so this is the only way to detect later edits.)

```text
87cf52fe777fac93ed9ac66fd612895daaf70550651e04cbe807c9a2faa935bb  tests/golden/camera.test.ts
6a775bb9e01f0ee296c2bd2c4cf1bbb48e52ecf446f41552d0301b158a355c2f  tests/golden/coverage-grid.test.ts
1aafac5b3308b1cb9ad33c50c91339ab605bd021109cc993b4d51e3b1630a0fd  tests/golden/gap-detector.test.ts
f3921685a8512324a35c32856b6c0f644a10bca14809e809b7dd97d21062f527  tests/golden/observed-rule.test.ts
29b2c12d72ec7306e55065fb24305a2524b1fee929fd0e1e7b03850a85a44283  tests/golden/peel-state-machine.test.ts
4ffa7012b4564d9a73129b845b43fb6e8e2785cc4cb3dda187f920e9e3b9fac5  tests/golden/run-scenario.test.ts
a2093544a6bbbe258332cb821ebf0d9721dc4a496597f4413e71ebfc2dec232c  tests/golden/scale-guard.test.ts
05739bd280d6fe8b62d562986084cc14f16dbc81684e648b8718de26cf4b6076  tests/golden/visibility.test.ts
bccad5031407d107f0158c979dcb2c9d519c0aaa29496a61b169b30ff43b3941  tests/golden/_api.ts
```

