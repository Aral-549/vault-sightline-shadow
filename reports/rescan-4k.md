# Rescan from the 4K video

Input: `video/video_20261203_193058.mp4` (HEVC, 3840x2160, 29.75 fps, 72.45 s, 227 MB). Not in git (`.gitignore`). CPU only; no paid or sign-in service. The Depth Anything model was downloaded from Hugging Face (free, no sign-in).

## Result

| | Old scan (720p clip) | New scan (4K clip) |
|---|---|---|
| Ceiling seen | no | no |
| Upper walls seen | no (cloud stops at ~1.3 m) | yes, up to ~2.4 m |
| Far side seen | thin | yes, walls on all sides |
| Door top seen | no | in the video yes; in the scan no |
| Room extent, metres (x, height, z; 2nd-98th percentile) | 1.76 x 1.44 x 2.86 | 5.71 x 2.37 x 5.95 |
| Points | 427,491 | 1,532,981 |
| `points.bin` | 6.8 MB | 23.4 MB |

**Door top.** The door top is visible in the video (frames 1-15, the brown door beside the wardrobe, and the open doorway next to it). It does not show up in the scan: the door wall left a gap in the fused cloud (see `room-scan/screenshots/4k-pov.png`, the dark area right of the wardrobe). So the room size is still a guess. A check that used only angles (phone at 1.5 m, door bottom on the floor) gave a door height of 4.7 m, which is not a real door. That means either the phone height or the camera tilt is off, so the scale here is not checked. Treat the new metre values as at least +/-30 %. The new extent is about 3x the old one in x and z. Both come from the same 1.5 m phone-height guess, so at least one of them is wrong. The old cloud stopped at 1.3 m height, so its scale had less to go on.

**Ceiling.** The clip never points up at the ceiling. The 28-31 s part looks at boxes on top of the wardrobe. From 31 s to the end it shows wardrobe close-ups, then the bathroom (a different room), then a close-up of the bathroom door. Those frames were left out.

Screenshots: `room-scan/screenshots/4k-cctv.png`, `4k-pov.png`, `4k-orbit.png`. POV and orbit show the room clearly: wardrobe, both beds, desk, chair, the red dado band, and the upper walls. The CCTV view is very close to a wall, so most of the frame is near-wall points.

## Method

The old pipeline (sequential matching + incremental mapping + depth scaled to sparse points) failed on this clip:

1. **SfM memory.** The first features run used pycolmap's default threads (one SIFT extractor per core) at 1280 px and 5000 features. It reached ~5.7 GB, and the conductor stopped it. Rerun at 960 px, 4000 features, `num_threads=3`: peak 0.5 GB.
2. **Fragments.** Sequential matching (overlap 6-14) split the walk into 4-9 small models (largest 41-78 frames). Exhaustive matching plus global SfM (GLOMAP, `pycolmap.global_mapping`) placed 110/110 main-room frames in one model, with a mean reprojection error of 0.66 px.
3. **No depth from SfM.** The phone turned on one spot. Camera centres spread ~7 % of the scene distance. Almost all sparse points ended up 50-54 units from the cameras, on a sphere instead of a box, and bundle adjustment logged "matrix not positive definite" again and again. Depth scaled to those points would be wrong, but the rotations are fine.

So the dense fill is new (`rotfuse.py`):

- Every frame keeps its SfM rotation and shares one centre.
- Depth-Anything-V2-small gives an inverse-depth map per frame (518x294 input).
- Each map is fitted (RANSAC + least squares, `iz = a*d + b`) to a shared equirectangular inverse-depth panorama (2048x1024) where they overlap, then written into it. The first frame sets the unit. 108/110 frames fused (`f_0023`, `f_0100` had too little overlap).
- `clean_rot.py` re-levels on a RANSAC floor plane (the mean image-up was 8.9° off). It sets the floor at the 3rd height percentile and scales so that the phone is at 1.5 m. Then the old cleanup runs: 3 cm cells seen by 3+ frames, an 8-neighbour floater cut, 1.2 cm dedupe, yaw to X/Z, keep 0 to 3.3 m height, and a CCTV corner pick (now skips corners where the lens would sit inside a wall).

| Step | Run time | Peak RAM |
|---|---|---|
| ffmpeg, 290 frames at 4 fps, 1280 px | 9.4 s | small |
| `pick.py` (blur cut) | 2.6 s | 47 MB |
| `sfm.py` (features + exhaustive matching, 110 frames) | 101 s | 499 MB |
| `gmap.py` (global SfM) | 48 s | 426 MB |
| `rotfuse.py` (depth + panorama fusion) | 70 s | 539 MB |
| `clean_rot.py` | 28 s | 1,242 MB |
| `shots.py` (headless Chromium) | not timed | not measured |

Final pipeline: about 4.5 min. Peak RAM is the process USS sampled every 0.3 s by `work/runstep.py`, which also kills a step at 3 GB or when less than 1.5 GB is free. Failed attempts and tuning took about 70 min more.

**Frame counts:** 290 extracted. The first 150 (main room, 0-37.5 s) were candidates, and 142 were kept after the blur cut. The final run used the first 110 (0-27.5 s): including 111-150 made both mappers drift by metres to 1e7 units. **Registered:** 110/110. **Fused:** 108.

## Files

- New: `room-scan/points.bin`, `room-scan/scene.json`, `room-scan/screenshots/4k-*.png`.
- Changed: `room-scan/viewer.html` (title names the 4K video; the orbit start radius now follows the scan size, because the walls enclose the old fixed 4.6 m orbit). `room-scan/README.md` (new method, restore note).
- Backup of the old scan: `room-scan/work/old/points.bin` and `scene.json` (local only, `room-scan/work/` is git-ignored). To restore, copy both back to `room-scan/`.
- The scripts are in `room-scan/work/` (`pick.py`, `sfm.py`, `gmap.py`, `imap.py`, `rotfuse.py`, `clean_rot.py`, `shots.py`, `runstep.py`, `door.py`). They are local only because `room-scan/work/` is git-ignored. Frames, the COLMAP database, the sparse models, the depth files and the model were deleted.

## App note (not rebuilt)

`app/scripts/copy-assets.mjs` copies `room-scan/points.bin` into `app/public/` at build time. `data/scene/room-shell.json` and `scripts/video_to_shell.py` (`pointsTransform`) were made for the **old** cloud's frame and scale. The new cloud has a different origin, yaw and scale, so the next app build would draw it out of line with the room-shell boxes until the shell is rebuilt. The app was not rebuilt, and `data/scene/` was not touched.

## Not checked

- The metric scale (see the door check above).
- Mouse look in POV (headless browser).
- Whether `room-shell.json` can be rebuilt from the new cloud.
