# How Kiro is used in this project

This file says what the Kiro files in `.kiro/` are for. It does not list history. Nothing here claims work that was not done.

## Specs: `.kiro/specs/vault-sightline-shadow/`
- `requirements.md`: what the demo must do, in "WHEN ... THEN the system SHALL ..." form. Each requirement names its contract. A traceability table lists the planned test file.
- `design.md`: parts, folders, key decisions.
- `tasks.md`: the build order (scene shell, engine and golden tests, app views and peel, planner and UI, adversarial test and demo). Tasks are ticked as work is done.

## Steering: `.kiro/steering/`
Rules that Kiro reads on every task.
- `product.md`: the honesty rule (never invent unseen content), demonstrative aid only, non-biometric, parked modes.
- `tech.md`: Vite + React + TypeScript + Three.js, pure TypeScript engine without Three.js, frozen golden tests.
- `structure.md`: folders, who owns what, naming.

## Hook: `.kiro/hooks/golden-tests-on-engine-save.json`
Runs `npm run test:golden` when a `.ts` file under `engine/` is saved. It uses the Kiro v1 hook format (`PostFileSave` trigger, command action). It needs a `test:golden` script in `package.json`, which does not exist yet (task 3.9 in `tasks.md`).

## Contracts: `contracts/`
Plain input -> expected output cases for each engine module and the peel. They are the source of truth for the golden tests. They are not a Kiro feature; the spec and steering point to them.

## What is written by hand and what Kiro did
Not recorded yet. Fill this in as the build goes on: list each part, who made it (Kiro agent or by hand), with the date. Do not backfill.
