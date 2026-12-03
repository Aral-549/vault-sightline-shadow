# Contract fix 3

Response to `reports/adversarial-1.md`. Only `contracts/` was changed (plus `reports/derive-fix-3.py`). `engine/`, `tests/`, `data/`, `app/` were not touched.

## Git
- Step 0: `git init`, `.gitignore` (node_modules/, dist/, room-scan/work/), commit `7a7b527` "baseline before contract-fix-3". This freezes `tests/golden/` as it was.
- Contract changes: commit `06df92d` "contract-fix-3" (8 contract files + `reports/derive-fix-3.py`).
- Check that no old case changed: `git diff 7a7b527 06df92d -- contracts` removes only rule-text lines (15 lines, each marked "fix 3" where reworded). No case row was edited or renumbered.
- Numbers come from the review, by hand, and from `reports/derive-fix-3.py` (steps and durations per hz, segment-vs-box with EPS shrink, peel pose at a = 19.25, interpolation). The engine was not run.

## Finding -> contract -> new cases

| Finding | Ruling | Contract | New cases |
|---|---|---|---|
| F1 | Step valid when `|step - 1000/hz| < 1`. `dtMs` unrounded. `durationMs = n x dtMs`. | CON-RUN, CON-GAP, README | CON-RUN 13a-13f, CON-GAP 51-55 |
| F2 | No change (fixed 20:59). | CON-OBS 11-14 | none |
| F3 | Frame: `head.seen`, `torso.seen`, `handsSeen [l,r]`. Gap pin = mean of hands seen at the last seen sample. | CON-RUN, CON-OBS, CON-GAP | CON-RUN 14, CON-GAP 38-41, CON-OBS 30 |
| F4 | `HOLE_INVALID` | CON-COV | CON-COV 23-26 (also 38, 41) |
| F5 | Strict interior = more than EPS, rays and inside tests. | CON-VIS | CON-VIS 48, 49 |
| F6 | Shape before placement, also for subjects. | CON-OBS, CON-RUN, CON-COV, CON-VIS | CON-OBS 24, CON-RUN 15 and 22, CON-COV 40-44, CON-VIS 60 and 63 |
| F7 | Bad state or BLOCKED/INSIDE without blockerId: `SAMPLES_INVALID`. | CON-GAP | CON-GAP 42-44 |
| F8 | Null entries, NaN distance, bad options: `SAMPLES_INVALID`. Bad pin input: `SUBJECT_INVALID`. | CON-GAP, CON-OBS | CON-GAP 45-48, CON-OBS 25-27 |
| F9 | `HEIGHT_OUTSIDE_SHELL` | CON-COV, README | CON-COV 27-29, 43, 44 |
| F10 | `SUMMARY_INVALID` | CON-COV | CON-COV 30-35 |
| F11 | Bowtie: `FLOOR_NOT_RECT` | CON-COV | CON-COV 36, 37 |
| F12 | `SHELL_INVALID`. Loaders throw coded errors, return deep copies. | CON-VIS, CON-RUN, README | CON-VIS 61-63, CON-RUN L4-L10 |
| F13 | `PEEL_EVENT_INVALID`, `PEEL_CONFIG_INVALID`. `tMs` finite integer. | CON-PEEL | CON-PEEL 27-30, 32-38 |
| F14 | Peel state is plain data (survives `structuredClone` and JSON). Unset = null. Config copied. | CON-PEEL | CON-PEEL 31, 39, 40 |
| F15 | `OCCLUDER_INVALID` (no pivot), `PROXY_INVALID` (id clash across lists). | CON-VIS | CON-VIS 50, 51 |
| F16 | Duplicate or missing subject id: `SUBJECT_INVALID`. `outsideRoom` per subject. No floor tolerance beyond EPS. | CON-RUN | CON-RUN 16-21 |
| F17 | Pose `tMs` finite integer, else `OCCLUDER_INVALID`. | CON-VIS | CON-VIS 52, 54 |
| F18 | Ties "equal within EPS", then `camId`. | CON-GAP (also CON-VIS, CON-OBS text) | CON-GAP 49, 50 |
| F19 | Note: scenario README "door" is a claim. Engine `wardrobe` blocker stands. | CON-RUN out of scope | none (note only) |
| F20 | Rule recorded: `engine/smoke.ts` moves to `scripts/`. The engine chat does the move. | contracts/README shared rules | none |
| F21 | Proxy with both shapes: `PROXY_INVALID` | CON-VIS | CON-VIS 53 |

## The 12 statements "stated but no golden test checks"
| Statement | Case |
|---|---|
| `maxRange` default 20, inclusive (point at 20.0) | CON-VIS 55 |
| `maxRange` default 20 (point at 20.1) | CON-VIS 56 |
| `seenBy` order "cam10" before "cam2" | CON-VIS 57 |
| INSIDE with two overlapping proxies: smallest id | CON-VIS 58 |
| `pos` interpolation | CON-VIS 59 |
| CON-OBS no cameras | CON-OBS 28 |
| CON-OBS 2 hands, one inside a proxy | CON-OBS 29 |
| CON-COV camera outside the shell on every call, never clamped | CON-COV 39 |
| README order: shape before placement (COV) | CON-COV 40, 41 |
| README order: camera before floor rect (COV) | CON-COV 42 |
| README order: placement before `GRID_EMPTY` (COV) | CON-COV 44 |
| README order: `PROXY_INVALID` before `OCCLUDER_INVALID` (VIS) | CON-VIS 60 |

## Decisions I made where the rulings left room (please check)
- `detectEvents` takes a fractional `dtMs` (no new option). Callers with 30, 24, 15, 60 Hz must pass it. `endMs` of an open-ended run is `startMs + durationMs`.
- Per-hand fields in CON-GAP samples (`handsWorld`, `handsSeenEach`) are optional, so the frozen CON-GAP tests (which have only `handsMean`) stay valid. `runScenario` always sends them.
- Codes for loaders: `loadScene` bad shell or null -> `SHELL_INVALID`; `loadScenario(null)` -> `SAMPLES_INVALID`; non-list `subjects` -> `SUBJECT_INVALID`.
- `outsideRoom` entry: `{startMs, endMs}`, `endMs` = last left-out frame time + `dtMs`. Missing time stretches (a gap in `t`) are not listed.
- Peel `state` gains a `config` field (plain, copied) so it survives cloning.
- CON-VIS case numbers differ from the review's proposal (the review used #49-#56): mine are #48-#63, mapped above.
- Frozen tests that will need new test code (by the test worker): all "Cases added in fix 3" sections. Existing tests should still pass, since no old case or number changed. One possible exception: any frozen test that builds a peel state and expects `Object.keys` without `config`, or `startMs` undefined instead of null. I did not read `tests/`.

## Not done / not checked
- Tests and engine were not read or run. "Implementation matches" and "Golden tests exist" boxes stay unticked.
- `.kiro/specs` (requirements, tasks) were not updated for the new codes.
