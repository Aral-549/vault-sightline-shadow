# App patches 1

## Applied (from the patch zip)
- `LICENSE`: MIT, new, at the root.
- `BUGLOG.md`: status changes.
- `app/src/Shadows.tsx`: wall triangle winding follows the surface normal, walls use FrontSide, shadow textures use LinearFilter.
- `app/src/store.ts`: the page starts paused (`playing: false`).
- `app/src/Hud.tsx`: selector refactor, Timeline split, "+ Add virtual CAM 03" planner button, CCTV burn-in label (text: SYNTHETIC SCAN VIEW).
- `app/src/styles.css`: burn-in, limits and planner button styles.
- `README.md`: removed the "press Pause first" step, added virtual CAM 03 to the planner section, added the MIT licence line (Xbot model and scan keep their own unverified-licence notes).

## Dropped or changed
- Dropped the "Honesty NN%" badge in `Hud.tsx` and the `.score` CSS. `product.md` parks the Honesty Score. Its maths also counted overlapping events across subjects twice.
- Changed the limits panel to `<details className="limits" open>`. The product rule says to show the limits while the scale basis is GUESS.

## Checks
- `npm run build` in `app/`: passed.
- `python app/scripts/b1_check.py`: ALL PASS, console clean.
- `npm run test:golden`: 314 passed (8 files).
- Screenshots: skipped because memory was low (about 1.9 GB free). The orbit wall fix, CCTV burn-in and planner with CAM 03 are NOT visually checked.
- The preview server was stopped and not restarted, also because of low memory.
- No test browser was left running.

Not touched: `engine/`, `contracts/`, `tests/`, `data/`.
