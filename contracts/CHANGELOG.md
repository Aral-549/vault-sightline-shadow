# Contract changelog (response to `reviews/contract-review-1.md`)

All "Reviewed by a human" boxes stay unticked. Numbers were re-done by hand before the reviewer's were taken. Where a number below says "re-checked", the author recomputed it independently and it agreed.

New file: `run-scenario.md` (CON-RUN). Rewritten files: all eight others, in part or whole.

## Rulings applied (from the conductor)
- B10: option 1 (new event `SUBJECT_UNOBSERVED`). B6: state `INSIDE`. B7: reviewer's rule. B9: new CON-RUN. B4: one tolerance 1e-9 in CON-CAM. H1/H2: pin at last observed position, else null. Scenario beat times are not asserted.

## Blockers

| ID | What changed |
|---|---|
| B1 | CON-VIS case 6 is now `(2,1.15,0.9)`, SEEN. Re-checked: rel (0,-0.85,0.9), |yc| 0.85 <= d 0.9; the old point was OUT_OF_FRAME (|yc| 1.4 > 0.9). |
| B2 | CON-VIS case 7 is now `(2,1.0,1.1)`, BLOCKED by `cab`. Re-checked: y = 1.182 at z 0.9. Case 8 now says INSIDE is tested before the frame test, and the point is also out of frame (|yc| 1.4 > 1.0). |
| B3 | CON-COV: case 3 (B alone) is now floor 16 / 50.0 and hand 24 / 75.0 / area 0.50. Re-checked column by column (table added). The "Case 4 check" paragraph is deleted. A+B is case 4. |
| B4 | CON-CAM "Tolerance": `EPS = 1e-9` for every `<=`, "strictly", "edge counts as in", "touching does not block". Referenced from CON-VIS, CON-COV, CON-PEEL, CON-RUN, README. New CON-CAM cases 9 to 13 for frame edges and the 0.05 near limit. |
| B5 | CON-VIS: the contradicting edge case is removed. Replaced by cases 19 (segment in a shared face plane: SEEN) and 20 (segment through both boxes: BLOCKED by the first), with a second proxy `cab2`. |
| B6 | CON-VIS states are `SEEN`, `OUT_OF_FRAME`, `BLOCKED`, `INSIDE` (blockerId = proxy), `OUTSIDE_SHELL`. CON-GAP counts BLOCKED and INSIDE as blocked and OUTSIDE_SHELL as OUT_OF_FRAME. Cases CON-GAP 20, 21, CON-OBS 12, 16. |
| B7 | CON-OBS "per-camera summary": any hand SEEN -> SEEN; else BLOCKED/INSIDE with the nearer hand's blocker, tie left; else OUT_OF_FRAME; distance to the mean of the points. Numeric cases CON-OBS 11 to 16 (case 15: one hand blocked, one out of frame, distance 1.9209). |
| B8 | CON-VIS "Join rule": shape from the shell occluder, pivot/keyframes/interpolation from the scenario, joined by id; shell keyframes ignored; no match -> `OCCLUDER_INVALID`; only `"linear"`. Cases 32 to 37. |
| B9 | New CON-RUN with loaders, order of checks, spans, samples, output, tiny hand-computed case (case 1) and the scale-mismatch-first case (case 3). |
| B10 | New event `SUBJECT_UNOBSERVED` in CON-GAP (runs of `observed = false` >= 400 ms, same run, duration, attribution rules; all OUT_OF_FRAME -> `NO_COVERAGE`). `BLIND_SPOT_GAP` kept for hands. Cases CON-GAP 24 to 30, CON-RUN 8 and 9. UI wording rule written in CON-GAP. The scenario data was not changed. |
| B11 | CON-PEEL: reduced-motion Esc/return in FREE emits `RESUME_VIDEO` when `wasPlaying`. Cases 12 and 12b. |
| B12 | CON-PEEL "Interface": `step(state, event) -> {state, pose, actions}`, action list, time rule (`startMs` = tMs of the starting event, `elapsed = tMs - startMs`, no tick counting). Case 8 now reads actions [PREVENT_DEFAULT]. |
| B13 | CON-RUN "Loaders": field map (`fovDeg`->`vFovDeg`, `resolution`->`imageW/imageH`, `pointsTransform.scaleRef`), adapter cases L1 to L3. README says engine functions take contract names. CON-SCALE input paths updated. |
| B14 | CON-COV: `total = gridPoints - excludedHole - excludedSolid`; `GRID_EMPTY` if either height has total 0, no partial result; visiblePct never computed with total 0. Case 15. |

## Minor

| ID | What changed |
|---|---|
| M1 | CON-CAM case 8 (yaw 90, pitch 30): pixel (751.74, 397.43). Re-checked. |
| M2 | CON-CAM: pitch range [-90, 90], NaN, yaw normalisation; error cases 14 to 22. |
| M3 | README "Error order" (one order for all contracts); CON-VIS "Error order"; cases CON-VIS 45, 46, CON-CAM 22. |
| M4 | CON-VIS: a camera strictly inside a proxy is an error; on a face is allowed (cases 43, 44). |
| M5 | CON-VIS: `maxRange` is Euclidean and inclusive (cases 22, 23). |
| M6 | CON-VIS join rule: pose time = `tMs / 1000`, float interpolation, tolerance 1e-9. Cases 24 to 31 now use `tMs`; added 2500 ms -> 62.5. |
| M7 | CON-VIS: `doorOpening` is ignored, the shell is a closed box. |
| M8 | CON-OBS inputs name `scenario.json` -> `subjects[].frames[]`, list the ignored fields, `handsOrder`, and `floorPos[1]` used as given. |
| M9 | README and CON-VIS, CON-GAP: ids sorted by code-point order. CON-GAP case 22 (cam10 before cam2). |
| M10 | CON-GAP events carry `subjectId` (option), CON-RUN sets it; the app maps ids to labels. |
| M11 | CON-COV rounding: round half up on the full-precision value, no -0. Case 21 tests it alone. |
| M12 | CON-COV cases renumbered 1 to 22 in order. The "proxy height 1.0" case now says "proxy with max y = 1.0". |
| M13 | CON-COV edge cases and README: scene README numbers use a 5 cm grid, not an oracle. |
| M14 | CON-SCALE: basis is trimmed; blank basis is invalid; `pointsTransform.scale` must equal `factorApplied` else `SCALE_INVALID`. Cases 11 to 19. |
| M15 | CON-PEEL pivot cases 22 to 26 (exactly 1.0 degree ok, 1.1 error, at the camera, behind). Note: the pivot for the 1-degree case is computed in code, not typed with rounded digits. |
| M16 | CON-PEEL: `returnButton` listed with Esc in every row; `orbitEnd` rows; default free pose = end pose; cases 18 to 19. |
| M17 | CON-PEEL pose rules: shortest yaw turn, pitch linear; case 20 (350 -> 0 goes via +10, result -1.25). |
| M18 | README decision 7 updated. `scenario.json` already has `scaleRef` of the same shape. Task 2.2 ticked in tasks.md. |
| M19 | README no longer says the numbers are exact; it says hand-computed, re-checked after review 1, not run by an engine. |

## Honesty and product checks

| ID | What changed |
|---|---|
| H1 | CON-GAP: `worldPin` is where the subject was last SEEN (hands mean at the last seen sample); null when the run starts at the first sample. Case 13 uses the seen position (2.0,1.0,2.0), not the unseen one. |
| H2 | CON-OBS "Pin position": pin at the last observed `floorPos` of the same span, else null ("position unknown"). Cases 17 to 19. CON-RUN frame output `pin`. |
| H3 | No change needed (reviewer: OK). Added to CON-GAP/CON-OBS/CON-RUN: frames outside the shell are left out by the caller and are not a gap (CON-RUN case 7). |
| H4 | No change needed (reviewer: OK). |
| H5 | requirements.md R6.5: the UI and README must state the limits (no ceiling scan, guessed mounts, box proxies, views are renders of the scan). |

## Section 6 gaps

| Gap | What changed |
|---|---|
| Grazing edge case | CON-VIS case 21 (segment touches the top-back edge of `cab`: SEEN). |
| Oriented proxy at 45 degrees | CON-VIS cases 17, 18 with worked numbers. |
| Camera outside the shell during a drag | CON-COV rule and case 18: error every call, never clamped, the app shows it. |
| One sample with caller `dtMs` | CON-GAP case 12. |
| CON-SCALE both missing, `pointsTransform` missing | CON-SCALE cases 11, 12. |
| Error codes without a numbered row | `PIVOT_OFF_AXIS` (CON-PEEL 22 to 26), `FLOOR_NOT_RECT`, `FLOOR_RECT_OUTSIDE_SHELL` (CON-COV 16, 17), `CAMERA_DUPLICATE_ID`, `OCCLUDER_INVALID`, `PROXY_INVALID` (CON-VIS 34 to 40), `SUBJECT_INVALID` (CON-OBS 20 to 23), `SAMPLES_INVALID` (CON-GAP 31 to 37). |

## Also changed (not from the review)
- `.kiro/specs/.../requirements.md`: R3.6, R3.7, R4.8 to R4.10, R5.6, R6.5, new R6b, R2.6, reduced-motion resume in R7.4, new traceability rows.
- `.kiro/specs/.../design.md`, `tasks.md`: `engine/run.ts`, `SUBJECT_UNOBSERVED`, pin rule, review tasks 2.2 to 2.4, `run.test.ts`.

## Not done, with reason
- Scenario data was not changed (option 2 in section 4 belongs to the scenario worker). The reviewer's approximate beat times (7.9 to 11.6 s, 21.4 to 24.8 s) are not written into any contract.
- No engine or test code exists, so "Implementation matches" and "Golden tests exist" stay unticked.
- Every number was re-derived by hand; nothing was run in code. The 5 cm scene numbers were not reproduced.

## Fix 2: CON-OBS cases 11 to 14 (see `reports/contract-fix-2.md`)
- Cases 11 and 12 gave a distance to the hands' mean of 3.0, but both hands were 2.0 (or 2.0 and 2.5) from the camera. A mean cannot be farther than both points. Now: case 11 distance 1.4142, case 12 distance 2.1360, from stated offsets from camera A.
- Cases 13 and 14 had no per-point inputs. Now each gives hand offsets and states; the mean distance is 3.0 in both. Tests inject per-point `{pos, state, blockerId}` directly, no geometry.
- Case numbers and cases 15 to 23 are unchanged. Re-derived with a small script (math.dist), not the engine.

## Fix 3: response to `reports/adversarial-1.md` (see `reports/contract-fix-3.md`)
No existing case was edited or renumbered. Rule text was changed only where an old sentence would contradict a ruling; each change is marked "fix 3" in the file. New cases are in a "Cases added in fix 3" section of each contract. Numbers were derived by hand and with `reports/derive-fix-3.py`, never from the engine. All "Reviewed by a human" boxes stay unticked.

| ID | Ruling | Where | New cases |
|---|---|---|---|
| F1 | A step is valid when `|step - 1000/hz| < 1` ms. Spans and events use the unrounded period; `durationMs = n x dtMs`. `dtMs` may be fractional. | CON-RUN rules 2 and 3, CON-GAP inputs and rule, README decision 8 | CON-RUN 13a to 13f, CON-GAP 51 to 55 |
| F2 | Already fixed in fix 2 (reviewer read too early). No change. | CON-OBS 11 to 14 | none |
| F3 | Honesty: frames carry `head.seen`, `torso.seen`, `handsSeen [left,right]`. A gap pin uses only the hands seen at the last seen sample (mean of seen hands). | CON-OBS output, CON-RUN output and sample, CON-GAP table | CON-RUN 14, CON-GAP 38 to 41, CON-OBS 30 |
| F4 | New code `HOLE_INVALID` (NaN, min above max, not 4 numbers, not a list). | CON-COV inputs | CON-COV 23 to 26, 38, 41 |
| F5 | "Strict interior" is more than EPS inside, for rays and inside tests alike (box shrunk by EPS). | CON-VIS rule 4 | CON-VIS 48, 49 |
| F6 | Errors follow the README order: shape before placement, also for subjects. | CON-OBS, CON-RUN rule 2, CON-COV | CON-OBS 24, CON-RUN 15, 22, CON-COV 40 to 44, CON-VIS 63 |
| F7 | A state that is not one of the four names, or BLOCKED/INSIDE without `blockerId`: `SAMPLES_INVALID`. | CON-GAP inputs | CON-GAP 42 to 44 |
| F8 | Null entries, NaN `distance`, bad `options`: `SAMPLES_INVALID`. Bad pin input: `SUBJECT_INVALID`. | CON-GAP inputs, CON-OBS pin section | CON-GAP 45 to 48, CON-OBS 25 to 27 |
| F9 | New code `HEIGHT_OUTSIDE_SHELL` (heights 0.05 and 1.05 must be inside the shell). | CON-COV inputs | CON-COV 27 to 29, 43, 44 |
| F10 | New code `SUMMARY_INVALID` (`seen` an integer in 0..total). | CON-COV | CON-COV 30 to 35 |
| F11 | A bowtie outline is `FLOOR_NOT_RECT` (all 4 edges axis-parallel). | CON-COV inputs | CON-COV 36, 37 |
| F12 | New code `SHELL_INVALID`. Loaders throw coded errors on null or wrong types and return deep copies. | CON-VIS inputs, CON-RUN Loaders | CON-VIS 61 to 63, CON-RUN L4 to L10 |
| F13 | New codes `PEEL_EVENT_INVALID` and `PEEL_CONFIG_INVALID`. `tMs` must be a finite integer. | CON-PEEL | CON-PEEL 27 to 30, 32 to 38 |
| F14 | Peel state is plain data and survives `structuredClone` and JSON. Unset fields are null. The config is copied. | CON-PEEL interface | CON-PEEL 31, 39, 40 |
| F15 | Shell occluder without pivot: `OCCLUDER_INVALID`. Id clash between furniture and occluders: `PROXY_INVALID`. | CON-VIS inputs, join rule | CON-VIS 50, 51 |
| F16 | Duplicate or missing subject id: `SUBJECT_INVALID`. Frames outside the shell are listed in `outsideRoom` per subject. No floor tolerance beyond EPS. | CON-RUN rules and output | CON-RUN 16 to 21 |
| F17 | `tMs` of a pose must be a finite integer, else `OCCLUDER_INVALID`. | CON-VIS join rule | CON-VIS 52, 54 |
| F18 | Distance ties are "equal within EPS", then `camId`. Also for the blocker-first tie in CON-VIS and the per-camera tie in CON-OBS. | CON-GAP rule | CON-GAP 49, 50 |
| F19 | Note only. The scenario README's door cause is a claim. The engine's `wardrobe` blocker stands. | CON-RUN out of scope | none |
| F20 | `engine/smoke.ts` moves to `scripts/`. Rule recorded in the README. The engine worker does the move. | README shared rules | none |
| F21 | A proxy with both `min`/`max` and `localMin`/`pivot`: `PROXY_INVALID`. | CON-VIS inputs | CON-VIS 53 |
| Untested statements | The statements named in the review's "Cases the contracts state but no golden test checks". | see `reports/contract-fix-3.md` | CON-VIS 55 to 60, CON-OBS 28, 29, CON-COV 39 to 44 |

## Fix 4: response to `reports/adversarial-2.md` (see `reports/contract-fix-4.md`)
No existing case was edited or renumbered. Numbers by hand, not from the engine. "Reviewed by a human" stays unticked everywhere.

| ID | Ruling | Where | New cases |
|---|---|---|---|
| M7 | `step` with a null or undefined state throws `PEEL_CONFIG_INVALID`, never `TypeError`. | CON-PEEL "Cases added in fix 4" | CON-PEEL 41 |
| M8 | Event `endMs` and `durationMs` are within 1e-9 of the exact value (hz 30, 60 frames: 2000). | CON-RUN | CON-RUN 13g |
| M9 | Status boxes: "Golden tests exist" ticked in all 8 contracts. "Implementation matches" ticked in 6; left unticked in CON-PEEL and CON-RUN until the engine passes #41 and #13g. BUGLOG: 19 entries set to fixed, entries for B1, M7, M8 added (open). | status boxes, BUGLOG.md | none |
| B1, M1 to M6 | App findings, no contract change. B1 has no golden case; app check in BUGLOG. | BUGLOG.md | none |
