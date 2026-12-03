# Kiro specs fix 3

Only `.kiro/` and `KIRO.md` were changed. `contracts/`, `engine/`, `tests/`, `data/`, `app/`, `README.md` untouched. Nothing was run in code; case numbers were copied from `contracts/CHANGELOG.md`, `reports/golden-fix-3.md` and `reports/engine-fix-3.md`.

## Changed
| File | Change |
|---|---|
| `.kiro/specs/.../requirements.md` | New: R2.7 to R2.9 (`SHELL_INVALID`, `OCCLUDER_INVALID`, `PROXY_INVALID`, EPS-shrunk box, ties), R3.8 (per-part and per-hand seen flags), R3.9, R4.6 extended (state, blockerId, null, options), R4.11 (hz tolerance), R5.7 to R5.11 (`HOLE_INVALID`, `HEIGHT_OUTSIDE_SHELL`, `SUMMARY_INVALID`, `FLOOR_NOT_RECT`, error order), R6b.6 to R6b.9 (loaders, `SUBJECT_INVALID`, `outsideRoom`, span rule), R7.7, R7.8 (`PEEL_EVENT_INVALID`, `PEEL_CONFIG_INVALID`, plain-data state), R9.4 to R9.6 (`npm run test:golden`, smoke in `scripts/`, BUGLOG). R3.3/R4.5 pin text now per-hand. Each new line names its contract and case numbers. Traceability table now uses real test file names and the new ranges. |
| `.kiro/specs/.../design.md` | Peel and smoke script rows; decision 3 (unrounded `1000/hz`); decision 2 (per-hand flags, `outsideRoom`); error table by group with the six new codes; testing notes. |
| `.kiro/specs/.../tasks.md` | Ticked 2.4, 3.1 to 3.9, 6.1a. Added 2.5, 2.6, 3.9b, 3.11, 3.12, 6.1a. Updated requirement ranges and test file names. Left open: 1.2, 1.4, 2.1, 3.10, 3.11, 3.12, 4 to 6. |
| `.kiro/steering/tech.md` | Error order and new codes, frame period rule, per-hand rule, `scripts/`, BUGLOG rule. |
| `.kiro/steering/structure.md` | `scripts/`, `reviews/`, `BUGLOG.md`, `KIRO.md`, `CON-RUN`, test name rule. |
| `KIRO.md` | Hook text now says `test:golden` exists. New "How Kiro built this" table (9 steps) with SHAs from `git log`, plus limits. |
| `.kiro/hooks/...json` | Not changed. Checked: PostFileSave, `npm run test:golden`; `package.json` has `test:golden`. |
| `.kiro/steering/product.md` | Not changed. Still true. |

## Facts to check
- Steps 1 to 4 in the KIRO.md trail have no commit SHA, because git started at `7a7b527`.
- Tasks 3.2 to 3.8 are ticked because `reports/engine-fix-3.md` shows 311 of 311 passing. Task 3.9 is ticked for the script and hook text only; the hook was not fired.
- Commit `4858413` (app wiring) is not in the trail.
- Steering ownership still says `.kiro/` belongs to the contract worker. Left as written.
