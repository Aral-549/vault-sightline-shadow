# CON-SCALE: scale guard

## Purpose
The engine refuses to run when the scenario was written for a different scale than the scene. It stops silent wrong answers when the scale guess is changed later (the scene scale is a guess, +/-20%).
It does not measure scale or fix it.

## Inputs
After the loaders (CON-RUN "Loaders"):
- `scene.scaleRef`: from `pointsTransform.scaleRef` of `data/scene/room-shell.json`, plus `scene.scale` from `pointsTransform.scale`. Fields used: `factorApplied` (number), `basis` (string). Other fields (method, notes) are ignored.
- `scenario.scaleRef`: the top-level `scaleRef` of `data/scenario/scenario.json`. Same two fields. The scenario author copies them from the scene when the scenario is made. (Checked: the current scenario file has the same fields as the scene.)

## Rule
`checkScale(scene, scenario)` returns ok only when both are present, valid, and:
- `factorApplied` is exactly equal (===, no tolerance), and
- `basis` is exactly equal (after trim).
Otherwise the engine throws, and no result is produced (no partial events, no coverage). The app shows the error in the page. It never falls back or rescales.

Error codes, checked in this order:
1. `SCALE_MISSING`: either side has no `scaleRef` (undefined or null), or the scene has no `pointsTransform`.
2. `SCALE_INVALID`: a `factorApplied` that is not a finite number > 0; a `basis` that is not a string with at least one non-space character; or `scene.scale` present and not equal to the scene `factorApplied`.
3. `SCALE_MISMATCH`: valid but different.
The error carries both values. `scene.scale` is compared only with the scene's own `factorApplied`; the guard does not use it for the scenario.

## Behaviour cases
| # | scene | scenario | Expected |
|---|---|---|---|
| 1 | factor 1.0, GUESS | factor 1.0, GUESS | ok |
| 2 | factor 1.0, GUESS | factor 1.2, GUESS | `SCALE_MISMATCH` (1.0 vs 1.2) |
| 3 | factor 1.2, GUESS | factor 1.0, GUESS | `SCALE_MISMATCH` |
| 4 | factor 1.0, GUESS | factor 1.0, MEASURED | `SCALE_MISMATCH` (basis differs). Re-stamp the scenario after measuring. |
| 5 | factor 1.0, GUESS | no `scaleRef` | `SCALE_MISSING` |
| 6 | no `scaleRef` | factor 1.0, GUESS | `SCALE_MISSING` |
| 7 | factor 0, GUESS | factor 0, GUESS | `SCALE_INVALID` (equal but not valid) |
| 8 | factor 1.0, GUESS | factor "1.0", GUESS | `SCALE_INVALID` (a string) |
| 9 | factor 1.0, GUESS | factor 1.0000001, GUESS | `SCALE_MISMATCH` (no tolerance) |
| 10 | factor 1.0, GUESS, `method` text A | factor 1.0, GUESS, `method` text B | ok. Extra fields are ignored. |
| 11 | no `scaleRef` | no `scaleRef` | `SCALE_MISSING` |
| 12 | no `pointsTransform` | factor 1.0, GUESS | `SCALE_MISSING` |
| 13 | factor 1.0, GUESS, `scale` 1.2 | factor 1.0, GUESS | `SCALE_INVALID` (the scene contradicts itself) |
| 14 | factor 1.0, GUESS, `scale` 1.0 | factor 1.0, GUESS | ok |
| 15 | factor 1.0, basis "  " | factor 1.0, basis "  " | `SCALE_INVALID` (blank basis) |
| 16 | factor 1.0, basis "GUESS " | factor 1.0, basis "GUESS" | ok (trim) |
| 17 | factor 1.0, GUESS | scaleRef `null` | `SCALE_MISSING` |
| 18 | factor NaN, GUESS | factor NaN, GUESS | `SCALE_INVALID` |
| 19 | factor 1.0, GUESS | factor -1.0, GUESS | `SCALE_INVALID` (invalid is reported before mismatch) |

## Edge cases
- The guard runs first in `runScenario` (CON-RUN case 3 checks this: no visibility call happens before it).
- Case 4 can look strict. It is deliberate: a measured scale replaces a guess, and old ground truth must be re-stamped by a person.
- Coverage-only calls (planner, no scenario) have no scenario `scaleRef`; they do not call the guard.

## Explicitly out of scope
- Showing the "scale +/-20%" note in the UI.
- Converting a scenario between scales.
- Checking other units (all data is in metres).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Golden tests exist for every behavior case above
