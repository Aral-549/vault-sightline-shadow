# app-pbr-2

Branch `pbr-2` from origin/master e3fde9e. Touched only `app/` and `video/`. Not touched: engine/, contracts/, tests/golden/, data/.

## Fixes
1. Door handle: moved to the room-facing door face, 5 mm proud (box 5 mm deep, centred 2.5 mm out). Same pivot group, so it turns with the door. The handle is visual only. The engine never sees it.
2. PBR furniture: solid meshes always drawn in pbr. White edges are off by default in pbr (`showProxies` starts false unless `?render=points|boxes`). The "Furniture boxes" toggle only shows or hides edges. points and boxes modes unchanged.
3. Furniture by real label: bed (frame plus soft top, bed_b plaid), desk (top slab plus 4 legs), chair (seat, back, legs), wardrobe (body, dark strip under the movable door, two panel doors). All parts stay inside each box. No text, no vault props.
4. Metal env: `ProceduralEnv` in `App.tsx` builds a small room scene and bakes it with PMREMGenerator. It is `scene.environment`, pbr only, off under `?quality=low`. No HDR file. Lights retuned: hemisphere 2.4, directional 1.5, SpotDown 16, SSAO softer in pbr.
5. Cove strips: now inward-facing FrontSide planes, same winding rule as the walls. They drop away with their wall.
6. Blind-spot texel: `CELL` 0.05 to 0.025 m. Hatch period kept at 0.25 m. Kept: build and b1_check pass. Smoothness was not measured on a real GPU (see not checked).
7. `video/video_20261203_193058.mp4` (0 bytes) removed with git rm.
8. Screenshots refreshed: `app/screenshots/pbr-orbit.png`, `pbr-cctv.png`, `pbr-points.png`, `pbr-boxes.png`. Browser closed by the script.

## Checks
- `npm.cmd run build`: OK.
- `npm.cmd run test:golden`: 314/314.
- `python app/scripts/b1_check.py`: ALL PASS, console clean.
- Screenshot console: no errors.

## Not checked / not done
- Frame rate at 2.5 cm on real hardware. Screenshots used software rendering (SwiftShader).
- Orbit screenshot is framed close (zoom-out wheel did not take). Speckle noise is visible from software SSAO.
- Cove strip hiding and handle look checked by code and one screenshot only, not every orbit angle.
- Left alone: local uncommitted `f4-*.png` changes, `app/scripts/pbr_probe.py`, two zip files.
