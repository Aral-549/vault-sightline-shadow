# AAA pipeline guidelines: review

Reviewer pass, read only. Base: local master d9cf9a4 (PR #1 patches-1). Nothing was run except version checks.
Labels: DONE (cite), TODO, CONFLICT (cite rule), NOT FEASIBLE (why).

## Machine facts (checked)
- Python 3.12.10, OpenCV 5.1.0 and ffmpeg 9.0.2 are installed. `open3d` and `torch` are NOT installed.
- No CUDA, 15.4 GB RAM, about 2.6 GB free. AWS GPU limit is 0 (conductor ruling).
- `data/scene/build_room_shell.py` has no CLI. It reads `room-scan/points.bin`, has the room box (2.67 x 3.17 x 2.7) and furniture boxes hard-coded, and writes into its own folder (`HERE`).
- `app/src` has no PBR code. `renderMode()` in `store.ts:54` knows only `points` and `boxes`.
- `.gitignore` holds only `node_modules/`, `dist/`, `room-scan/work/`. `video/` has a 13 MB mp4 and a 0-byte file, and is not ignored.

## Hard rules: how the guideline doc fits
- Do not touch `engine/`, `contracts/`, `tests/golden/`: fine. Every item below stays in `app/`, `scripts/`, `data/scene/generated/`, `README`.
- Golden count: doc says 311, repo has 314 (`reports/app-patches-1.md`). MINOR: tell the user the doc is stale. Never lower the number.
- Honesty (`product.md`): see the skin section. This is where most conflicts sit.

## Task A: video_to_shell.py
| Sub-step | Verdict |
|---|---|
| CLI `--video --out --theme vault` | TODO. New file `scripts/video_to_shell.py`. Output must go to `data/scene/generated/` (ruling). |
| ffmpeg fps=2, scale 1280, drop blur (Laplacian var < 40), cap 40-60 | TODO, feasible. ffmpeg and OpenCV are present. Note: the existing scan used 4 fps / 960 px. |
| Median image for fixed CCTV clips | TODO, feasible (numpy). Only useful for a fixed camera. The current video is a hand-held walk, so it does not apply. |
| VGGT-1B / MASt3R on CUDA | NOT FEASIBLE. No CUDA, no torch, 2.6 GB free. VGGT-1B needs about 4+ GB weights in RAM. Parked (ruling). Leave a clear `--engine cpu` default. |
| CPU fallback via `build_room_shell.py`, basis GUESS +/-20% | PARTLY. The script is not callable: paths and box numbers are hard-coded. BLOCKER for a clean reuse: do NOT edit `build_room_shell.py` (it owns the committed `room-shell.json`). Copy its logic or import functions into the new script. |
| Open3D RANSAC floor plane | NOT FEASIBLE as written. `pip install open3d` is heavy, and the rule says no pip install now. Use numpy RANSAC (about 15 lines) on `points.bin`. |
| Walls from 2% / 98% quantiles | TODO, feasible with numpy. MINOR: the scan has thin far-side points (`data/scene/README.md`), so the quantiles will shrink the room. Label as GUESS. |
| Ceiling 2.7 m default, `ceilingAssumed: true` | TODO. 2.7 m is already the shell height (`README.md` in data/scene says "ceiling height" is guessed). The flag `ceilingAssumed` does not exist in the schema. Check the `RoomShell` type in `store.ts` and `engine` shell validator. An unknown key may raise `SHELL_INVALID`. BLOCKER if added to a file the engine loads. Put it under the existing `guessed` field instead. |
| DBSCAN / YOLO / SAM2 for furniture and hinged occluders | NOT FEASIBLE for YOLO/SAM2 (torch, weights, offline). DBSCAN: needs scikit-learn (not checked). A height-map clustering in numpy is what the existing script does. A hinged occluder cannot be found from points. It needs a person-set pivot. |
| Validate with `npx tsx scripts/smoke.ts` | DONE as a tool (`scripts/smoke.ts` exists). Run it on the generated file only. Check that it can take a path. |
| Semantic kind | CONFLICT risk with `product.md` honesty. A label like "locker" is a guess. Use only the existing kinds (`static`, `movable`) plus a free `label`. |

Bar for the `video_to_shell.py` item:
1. Runs on CPU in under 2 GB peak RAM, no network, no new pip package.
2. Writes only `data/scene/generated/room-shell.json` (+ preview). Never writes `data/scene/room-shell.json` or `app/public/`.
3. Output passes the engine shell loader and `npx tsx scripts/smoke.ts` pointed at it. Every box has `basis: GUESS`. Scale basis stays GUESS +/-20%.
4. Errors use contract codes. No silent fallback to "empty room".
5. Output is deterministic for a fixed seed (RANSAC seed set). Add a one-line README in `generated/`.
6. `npm run test:golden` still 314 green.

## Task B: video_to_tracks.py
- Parked (ruling: the video has no people). RTMPose-m also needs torch or onnx weights and a download. NOT FEASIBLE offline now.
- CONFLICT if built anyway: `tech.md` says a pin or body comes only from what was seen, and `data/scenario/` is owned by the scenario worker. Do not write `scenario.json`.

## Task C: PBR skin
| Sub-step | Verdict |
|---|---|
| `app/src/pbrTextures.ts`, procedural canvas textures | TODO, feasible, offline (canvas). Matches `tech.md` "no CDN". |
| Marble floor, ribbed wall, chrome locker grid with LED dots | TODO. CONFLICT on the locker grid: see below. |
| Walls inward, FrontSide | PARTLY DONE. `RoomShell` uses a BackSide box (`Room.tsx:41-46`). `Shadows.tsx:36` already uses FrontSide for walls and aligns winding (`Shadows.tsx:18-22`). A PBR wall must use the same normals as the engine surface, or it will hide the shadow overlay. |
| ACES exposure 1.18 | PARTLY DONE. ACES already set (`App.tsx:79`). Exposure is not set. MINOR. |
| PCFSoftShadowMap | TODO. `gl.shadowMap` is not enabled. `castShadow` exists only on the door (`Room.tsx:132`). MINOR for memory: shadow maps cost RAM on this laptop. Keep `?quality=low` without them. |
| FogExp2 #070a10 0.04 | TODO. Now a linear fog `#10151b` 9-20 (`App.tsx:15`). The dark fog will hide the shadow overlay and the walls. MINOR. |
| LED cove strips, spot + amber light | TODO, feasible. Lighting only. Use no real shadow casters from the LEDs. |
| Metallic occluder with handle on the same pivot, matching localMin/localMax | TODO. The occluder group is at `o.pivot` (`Room.tsx:131`). The handle must be a child of that same group. It must stay inside the engine box, or the drawn door will differ from what is raycast. BLOCKER if it exceeds localMin/localMax. |
| Additive camera cones, opacity 0.07 | TODO. `Marker` draws line frustums (`Room.tsx:174-202`). Add a toggle. Cone angle must use the engine `fovDeg` and `c.position`. |
| Default `?render=pbr`; keep points and boxes | CONFLICT. See next section. |

### Does a PBR default break something?
- BLOCKER: `product.md` / `tech.md`: "The point cloud is looks only. `?render=points` must always work." Keep `points` working with the current look. A new default is allowed only if `points` and `boxes` still load unchanged. Safest: keep `points` the default and add `?render=pbr` as opt-in. If the user insists on the default, the item must say so in the report.
- BLOCKER: honesty. Stylised textures are not the room's real look. The UI must say "Stylised skin, not the real room" while PBR is on. Add it next to the existing "SYNTHETIC SCAN VIEW" label (`Hud.tsx:207`). The existing burn-in text says the view is a render of the scan. Marble and chrome make it false for PBR. Without the new label this breaks `product.md` ("camera views are renders of the room scan. Say so").
- BLOCKER: `b1_check.py` loads `?quality=low` and checks page text (`'Scale is a GUESS (+/-20%)'`, `'demonstrative aid, not evidence'`, `'Legs and arms are animation'`, `'Events not computed'`), reads `window.__app`, `window.__cam`, and clicks `text=Planner`, `text=CAM 02`. A skin change must keep all those strings, the globals and the buttons. It also expects a clean console: a missing texture or a WebGL warning from a shader fails the run. No check reads the render mode, so default `points` is safe for it. Do not run it now (browser, memory).
- MINOR: `b1_check.py` uses swiftshader (software GL). PBR with soft shadows and SSAO will be slow there. Gate PBR extras off when `quality=low`.
- MINOR: SSAO + fog + exposure change the look of the crimson hatch. The shadow material has `toneMapped: false` (`Shadows.tsx:37`), so exposure will not change it, but the dark fog may. Check by eye later.

### Do "vault" skins invent content?
- Marble floor, ribbed wall: pure paint. OK if labelled stylised.
- Chrome locker grid with LED dots on the wardrobe: CONFLICT. The scan shows a wardrobe, not lockers. Lockers are invented content (`product.md`: never invent unseen content). Also the wardrobe height 2.0 m is a guess (`data/scene/README.md`). Allowed: a neutral metal panel with no locker grid, or a grid only on a surface that carries the "stylised" label. Recommend: drop the lockers, keep a plain brushed-metal box.
- LED dots: harmless as lighting, but must not read as cameras or alarms.
- Unseen surfaces: must stay matte void + crimson contour + hatch. PBR must never texture a shadow surface. The `Shadows` overlay draws on top (`renderOrder 2`, `depthWrite false`), so it still shows. Only when the camera view is locked (`alpha 0`) does the PBR skin show the scan-real look. MINOR: in the CCTV view no shadow is drawn, so marble will show on surfaces no camera sees. Label covers this.
- Subjects: unchanged. Neutral shapes. Do not add faces, skin or hair (`product.md` non-biometric).

Bar for the PBR skin item:
1. `?render=points` and `?render=boxes` render exactly as before (screenshot compare is optional; at least load without console errors).
2. Visible stylised label while PBR is on. SYNTHETIC label stays. Scale GUESS note stays.
3. No texture on engine shadow surfaces. No pose, hand or object drawn that no camera saw.
4. Occluder skin sits inside `localMin/localMax` on the same pivot.
5. `npm run build` passes. `npm run test:golden` 314 green. `b1_check.py` is run once by one person when memory is free. Tell the user if not run.
6. Memory: no textures larger than 1024 px, no new dependency, no real shadow map under `quality=low`.
7. Reduced motion respected (no animated LED pulse when `reducedMotion()`).

## Task D: store / Shadows / Hud / licence / repo hygiene
| Sub-step | Verdict |
|---|---|
| Shadows winding, FrontSide walls, LinearFilter | DONE: `Shadows.tsx:18-22, 34, 36`. Not visually checked (`app-patches-1.md`). |
| `store.ts` `playing: false` | DONE: `store.ts:43`. |
| Hud split Timeline / CctvBurnIn | DONE: `Hud.tsx:205-224`. Not visually checked. |
| Honesty Score pill | CONFLICT (`product.md` parks it). Dropped (ruling). |
| Limits in `<details>` | DONE, open by default (`Hud.tsx`, `styles.css:72-76`). Ruling kept. |
| "+ Add virtual CAM 03" | DONE per `reports/app-patches-1.md`. Not visually checked. |
| MIT LICENSE | DONE: `LICENSE` at the root. MINOR: the scan and the Xbot model have unverified licences (README notes it). |
| Drop 0-byte videos, ignore big raw videos | TODO. One 0-byte file in `video/`. Deleting a file is a delete: confirm with the user, or just add `video/*.mp4` to `.gitignore`. Check `git ls-files video` first (not run). Whoever edits `.gitignore` is a third owner, see below. |
| Keep `.kiro` committed | DONE. `.kiro/` has hooks, specs, steering. Not ignored. |

Checks list from the doc:
- `npm run test:golden`: not run here. Last known 314 pass.
- `npx tsx scripts/smoke.ts`: exists. Not run.
- `cd app && npm run build`: last pass, per report.
- `python app/scripts/b1_check.py`: last ALL PASS, per report. Needs a browser. Not run here.
- Visual checks (near walls cull, peel within 350 ms, Esc back, unseen hands hidden, `CAMERA_OUTSIDE_SHELL` keeps last valid coverage): the last three are covered by `b1_check.py` (M4, M5) and earlier fix-3 shots. The wall cull and peel timing are NOT visually checked since the patch. TODO, one screenshot pass when memory allows.

## File ownership (no two items write the same file)
| Item | May write | Must not write |
|---|---|---|
| App PBR skin | `app/src/pbrTextures.ts` (new), `app/src/Room.tsx`, `app/src/App.tsx`, `app/src/store.ts` (renderMode only), `app/src/styles.css`, `app/src/Hud.tsx` (label only), `app/README.md` | `Shadows.tsx` (leave as is), `engineBridge.ts`, `data/`, `scripts/`, root `README.md` |
| video_to_shell.py | `scripts/video_to_shell.py` (new), `data/scene/generated/**`, `data/scene/generated/README.md` | `data/scene/build_room_shell.py`, `data/scene/room-shell.json`, `data/scenario/**`, `app/public/**`, `scripts/smoke.ts` |
| Repo hygiene (optional) | `.gitignore`, `video/` (after user OK) | everything else |
| Root `README.md` | One owner only: the conductor, after both items land. | |

`scripts/smoke.ts` is shared and read only for both. If it needs a path argument, the video item reports it instead of editing it.

## Summary of rulings checked
- Honesty pill dropped: agrees with `product.md`.
- Limits open by default: agrees with `product.md` (note shown while basis is GUESS).
- Generated folder, no replace of `room-shell.json` / `scenario.json`: agrees with the ownership table in `structure.md`.
- Task B and GPU parked: agree. Nothing here can run them.
- Skins labelled stylised: required, and not enough alone. Drop the locker grid.

BLOCKER list: (1) PBR default vs "points must always work"; (2) no "stylised" label; (3) locker grid invents content; (4) `ceilingAssumed` key may fail the engine shell check; (5) handle outside localMin/localMax; (6) `build_room_shell.py` not callable, must not be edited.
MINOR list: stale golden count in the doc; Open3D replaced by numpy; fog hides overlay; shadow map memory; swiftshader speed; 0-byte video; wall/peel not visually checked after the patch.
