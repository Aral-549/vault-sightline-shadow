# How Kiro is used in this project

This file says what the Kiro files in `.kiro/` are for, and how the project was built so far. Nothing here claims work that was not done.

## Specs: `.kiro/specs/vault-sightline-shadow/`
- `requirements.md`: what the demo must do, in "WHEN ... THEN the system SHALL ..." form. Each requirement names its contract and case numbers. A traceability table lists the test file.
- `design.md`: parts, folders, key decisions, the error codes by group.
- `tasks.md`: the build order. Tasks are ticked as work is done. Open items stay open (for example: scale decision, human review of contracts, fuzzing, app work).

## Steering: `.kiro/steering/`
Rules that Kiro reads on every task.
- `product.md`: the honesty rule (never invent unseen content), demonstrative aid only, non-biometric, parked modes.
- `tech.md`: Vite + React + TypeScript + Three.js, pure TypeScript engine without Three.js, error order, frame-period rule, frozen golden tests.
- `structure.md`: folders (including `scripts/` and `reviews/`), who owns what, naming.

## Hook: `.kiro/hooks/golden-tests-on-engine-save.json`
Runs `npm run test:golden` when a `.ts` file under `engine/` is saved. It uses the Kiro v1 hook format (`PostFileSave` trigger, command action). The `test:golden` script exists in `package.json`. Not checked: that the hook fires inside Kiro on a save.

## Contracts: `contracts/`
Plain input -> expected output cases for each engine module and the peel. They are the source of truth for the golden tests. They are not a Kiro feature; the spec and steering point to them. Numbers in them were worked out by hand or by a small script, never taken from the engine. No human has ticked "Reviewed by a human" yet.

## How Kiro built this
Each step was done by a separate chat (a worker) with one job. Reviews and tests were done by workers other than the author where noted. Git was started after step 5 (commit `7a7b527`), so steps 1 to 5 have no commit of their own.

| Step | What happened | Result | Evidence |
|---|---|---|---|
| 1. Contracts first | Plain input -> output contracts were written before any code. | 8 contracts, then CON-RUN was added. | `contracts/` |
| 2. Plan review | A reviewer read the plan and the scan. | The scan is a 1.8 x 2.9 m room, not a vault. The scanned room became the demo room, "vault" is story only. | `reviews/plan-review-1.md` |
| 3. Contract review | A reviewer redid every number by hand. | 14 blockers and 19 minor problems. 3 would have made the engine and tests disagree. All were answered. | `reviews/contract-review-1.md`, `contracts/CHANGELOG.md` |
| 4. Golden tests and engine | Tests were written from the contracts in one pass, the engine in another. | First engine and tests existed. | `tests/golden/`, `engine/`, `reports/test-report.md` |
| 5. Adversarial review 1 | A third pass tried to break the engine and tests. | 4 blockers and 17 minor findings (F1 to F21). Examples: 30 Hz data lost events, a pin could use an unseen hand, bad floor holes were ignored. | `reports/adversarial-1.md`, commit `7a7b527` (baseline, freezes `tests/golden/`) |
| 6. Contract fix 3 | The findings were written into the contracts as new cases. No old case was edited. | New codes, per-hand flags, `outsideRoom`, hz tolerance. | commits `06df92d` (contracts), `df80c6c` (report), `reports/contract-fix-3.md` |
| 7. Golden fix 3 | New cases were added to the tests by a worker that did not read `engine/`. | At that point 278 passed and 33 failed, as expected. 19 entries in `BUGLOG.md`. | commits `40a112d`, `9b72aef`, `reports/golden-fix-3.md` |
| 8. Engine fix 3 | The engine was changed to the new rules. `smoke.ts` moved to `scripts/`. | `npm run test:golden`: 311 of 311 pass. `npx tsc --noEmit` clean. | commit `91c27eb`, `reports/engine-fix-3.md` |
| 9. Specs fix 3 | `.kiro/` and this file were brought up to date. | See the report. | `reports/kiro-fix-3.md` |

Limits of this trail:
- 311 of 311 means the engine matches the golden tests. The tests come from contracts that no human has reviewed yet.
- `observe` and `computeCoverage` are not fuzzed. The 19 `BUGLOG.md` entries are still marked `open`.
- Adversarial review 2 has not happened. The app was wired to the engine in a later commit and is not covered by this trail.

## What is written by hand and what Kiro did
Not recorded yet. Fill this in as the build goes on: list each part, who made it (Kiro agent or by hand), with the date. Do not backfill.
