# Tech

## Stack
Vite + React + TypeScript (strict) + Three.js. Static front end, no server, no sign-in, no paid service. Everything runs offline (Three.js is a local copy, no CDN fonts or links).

## Engine rules
- `engine/` is pure TypeScript. It must not import Three.js, React or the DOM. Plain arrays and numbers in, plain objects out.
- Engine time is integer milliseconds. Units are metres. Frame: right-handed, Y up, yaw 0 looks along -Z (see `contracts/camera-conventions.md`).
- Visibility is CPU rays against box proxies and the box shell. Never against the point cloud.
- Errors have codes from the contracts. Never swallow an error as "not visible" or "0 %".
- `runScenario` calls the scale guard first.

## Tests
- Golden tests in `tests/golden/`, one file per contract, one test per contract case, numbers copied from the contract.
- Golden tests are frozen: add cases, never edit or delete one without a person's approval.
- Expected values come from the contracts or an independent geometry script, never from running the engine.
- Write the tests in a separate pass from the engine code. After the engine, switch to an adversarial reviewer pass.
- Command: `npm run test:golden`.

## App rules
- The app draws and handles input. Logic that has a contract lives in `engine/`.
- The point cloud is looks only. Render mode flag `?render=points` must always work.
- Memory is tight: do not run the dev server and heavy tools at the same time.
