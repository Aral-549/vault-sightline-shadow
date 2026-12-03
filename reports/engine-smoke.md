# Engine smoke run (not a test)

Real files: `data/scene/room-shell.json`, `data/scenario/scenario.json`. Views are renders of the room scan; scale is a GUESS (+/-20%).
Run time: 10 ms. Subjects: Subject A (1 span(s), 191 frames), Subject B (1 span(s), 96 frames).

## Events

| Subject | Type | Start | End | Duration | Blocker | Last seen by | Last seen at | Pin (last seen position) | Open ended |
|---|---|---|---|---|---|---|---|---|---|
| Subject A | BLIND_SPOT_GAP | 7.9 s | 11.6 s | 3.7 s | wardrobe | CAM 02 - far corner | 7.8 s | (1.33, 1.02, 2.59) m | false |
| Subject B | SUBJECT_UNOBSERVED | 21.4 s | 24.8 s | 3.4 s | NO_COVERAGE | CAM 01 - door corner | 21.3 s | (1.88, 0.00, 0.38) m | false |

## Observed per subject

- Subject A: 0.0 s to 19.0 s, 191/191 frames observed.
- Subject B: 20.0 s to 29.5 s, 62/96 frames observed.

## Coverage, door closed (0.25 m grid, 2 cameras)

```json
{
 "floor": {
  "gridPoints": 99,
  "excludedHole": 71,
  "excludedSolid": 0,
  "total": 28,
  "seen": 28,
  "visiblePct": 100,
  "mutualBlindPct": 0,
  "mutualBlindAreaM2": 0
 },
 "hand": {
  "gridPoints": 99,
  "excludedHole": 71,
  "excludedSolid": 0,
  "total": 28,
  "seen": 26,
  "visiblePct": 92.9,
  "mutualBlindPct": 7.1,
  "mutualBlindAreaM2": 0.13
 }
}
```

Note: the 5 cm numbers in `data/scene/README.md` are a different grid. Not compared.

Engine output only. Not checked against an independent geometry script. Beat times in the scenario README are claims.
