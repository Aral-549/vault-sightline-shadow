# App: stylised PBR room skin (pbr-1)

## What changed
- `app/src/pbrTextures.ts` (new): canvas textures, 1 m tiles, max 1024 px, offline. Terrazzo floor #181e27 with veins and brass 1 m seams (rough 0.24, metal 0.35). Ribbed wall #252d3a (rough 0.55, metal 0.45). Brushed metal for furniture. No locker grid.
- `Room.tsx`: PBR floor and four inward walls (FrontSide, same origin/u/v/normal as the engine surfaces in `Shadows.tsx`, so near walls cull when orbiting outside and the shadow overlay stays on top). Dark baseboard strip lifted 0.004 m (overlay is 0.012 m). No ceiling. Furniture and wardrobe door in brushed metal. Door handle (0.03 x 0.2 x 0.02 m) is a child of the same pivot group, inside localMin/localMax. Warm LED cove strips (pulse off under reduced motion). Additive camera cones, opacity 0.07, from `fovDeg` and `position`.
- `App.tsx`: exposure 1.18, PCFSoftShadowMap, soft spot light (only shadow caster), amber point light, lighter fog (14 to 32 m) in pbr only.
- `store.ts`: `renderMode` is now `pbr | points | boxes`, default `pbr`. Added `showCones` (needed for the cone toggle).
- `Hud.tsx`: "Stylised skin, not the real room" in the CCTV burn-in and in a badge in other views, next to SYNTHETIC SCAN VIEW. "Camera cones" checkbox. No Honesty Score.
- `?quality=low`: skin only. No shadow map, no extra lights, cove strips or cones.
- `?render=points` and `?render=boxes` code paths unchanged (pbr-only branches).
- `app/scripts/pbr_shots.py`: screenshot helper. Also added by request: `scripts/video_to_shell.py`, `scripts/check-shell.ts`, `data/scene/generated/`, `reports/video-to-shell.md`, `reviews/aaa-pipeline-review.md`. The script is a candidate shell generator; it does not replace `data/scene/room-shell.json`.

## Checks
- `npm run build` (app): pass.
- `npm run test:golden`: 314/314.
- `python app/scripts/b1_check.py`: ALL PASS, console clean (run with `?quality=low`, so the shadow map and extras were not exercised by it).
- Screenshots: `app/screenshots/pbr-orbit.png`, `pbr-cctv.png`, `pbr-points.png`, `pbr-boxes.png`. Console empty.

## Not done / not checked
- Look tuning stopped by the owner. In the last screenshots the floor reads very dark, the lit patch looks streaky, and wall tone is warm brown near the amber light. The crimson hatch readability under the new fog was not verified by eye in an unlocked view.
- Orbit-outside wall cull and door handle motion were not checked visually.
- Furniture boxes toggle hides the metal furniture in pbr.
- Screenshots use software GL; real GPU look and performance not checked.
- `points` and `boxes` were rendered once without errors, not pixel-compared.
- Veins on the floor tile are not wrapped; a faint cut may show at tile edges.

## PR
https://github.com/Aral-549/vault-sightline-shadow/pull/2
