# Structure

```
Kiroween/
├── data/
│   ├── scene/       room-shell.json (boxes, cameras, walkable floor), README.md. Do not hand edit; rebuild with its script.
│   └── scenario/    scenario.json (subject frames, occluder keyframes, scaleRef), ground truth
├── contracts/       one behaviour contract per module, README.md index. Written first.
├── engine/          pure TypeScript, no Three.js. camera, visibility, observed, gaps, coverage, scale, peel
├── app/             Vite + React + Three.js. views, planner, timeline
├── tests/golden/    frozen golden tests, one file per contract
├── reports/         test-report.md with pasted output, plan reviews, screenshots
├── room-scan/       the scan and its viewer (looks only)
└── .kiro/           specs, steering, hooks
```

## Ownership
- `contracts/` and `.kiro/`: the contract worker only.
- `data/scene/`: the scene worker. `data/scenario/`: the scenario worker.
- `engine/`: the engine worker. `tests/golden/`: a different worker from `engine/`.
- `app/`: the app workers (views and peel, planner and UI).

## Naming
- Contract ids: `CON-CAM`, `CON-VIS`, `CON-OBS`, `CON-GAP`, `CON-COV`, `CON-SCALE`, `CON-PEEL`.
- Test file names match the contract: `visibility.test.ts` tests `contracts/visibility.md`.
- Each test title starts with the contract id and case number, for example `CON-VIS #5`.
