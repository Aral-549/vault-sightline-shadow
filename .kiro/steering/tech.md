# Tech

## Stack
Vite + React + TypeScript (strict) + Three.js. Static front end, no server, no sign-in, no paid service. Everything runs offline (Three.js is a local copy, no CDN fonts or links).

## Engine rules
- `engine/` is pure TypeScript. It must not import Three.js, React or the DOM. Plain arrays and numbers in, plain objects out.
- Engine time is integer milliseconds. Units are metres. Frame: right-handed, Y up, yaw 0 looks along -Z (see `contracts/camera-conventions.md`).
- Visibility is CPU rays against box proxies and the box shell. Never against the point cloud.
- Errors have codes from the contracts. Never swallow an error as "not visible" or "0 %".
- `runScenario` calls the scale guard first.
- Error order for every function: scale, shape, placement, result (`contracts/README.md`). Codes added in fix 3: `HOLE_INVALID`, `HEIGHT_OUTSIDE_SHELL`, `SUMMARY_INVALID`, `SHELL_INVALID`, `PEEL_EVENT_INVALID`, `PEEL_CONFIG_INVALID`. Loaders throw coded errors and return deep copies.
- Frame period is the unrounded `1000/hz` ms. A step is valid when it is within 1 ms of it (`|step - 1000/hz| < 1`). Do not round `dtMs`.
- A pin or a drawn body part comes only from what was seen: per-hand flags (`handsSeen`), never the unseen hand. Frames outside the shell go to `outsideRoom`.
- `engine/` holds engine code only. Scripts that read files (`smoke.ts`) live in `scripts/` (`npm run smoke`).

## Tests
- Golden tests in `tests/golden/`, one file per contract, one test per contract case, numbers copied from the contract.
- Golden tests are frozen: add cases, never edit or delete one without a person's approval.
- Expected values come from the contracts or an independent geometry script, never from running the engine.
- Write the tests in a separate pass from the engine code. After the engine, switch to an adversarial reviewer pass.
- Command: `npm run test:golden`. The hook in `.kiro/hooks/` runs it on a save in `engine/`.
- Every bug gets a `BUGLOG.md` entry and a golden case before it counts as fixed.

## App rules
- The app draws and handles input. Logic that has a contract lives in `engine/`.
- The point cloud is looks only. Render mode flag `?render=points` must always work.
- Memory is tight: do not run the dev server and heavy tools at the same time.
