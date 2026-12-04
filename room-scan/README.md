# Room scan (Vault Sightline Shadow)

A 3D point cloud of the room, built from `..\video\video_20261203_193058.mp4` (4K, 72 s; not in git, 227 MB), with a browser viewer. The earlier scan from `6091370112382673520.mp4` is kept locally in `work\old\` (`points.bin`, `scene.json`); copy both back here to restore it. Full rebuild notes: `..\reports\rescan-4k.md`.

## Open it

```powershell
cd C:\Users\h3r0\Downloads\Downloads\Kiroween\room-scan
python -m http.server 8000
```

Then open http://localhost:8000/viewer.html . (Opening the file directly with `file://` will not work: the browser blocks loading `points.bin`.) Works offline; Three.js is in `lib\`.

| Key / button | View | Controls |
|---|---|---|
| 1 · CCTV | Fixed corner mount, 2.4 m up, looking down | none (locked) |
| 2 · Person POV | Eye height 1.6 m, starts where the phone was | click = mouse look, W A S D walk, Shift = faster, Esc frees mouse |
| 3 · Orbit | Free view around the room | drag = orbit, right/Shift-drag = pan, wheel = zoom |

Moving between views is a 1.5 s eased glide. `viewer.html?view=cctv` (or `pov`, `orbit`) opens straight in a view. The thin blue line is the path the phone took while filming. Dark/empty areas are places the video never saw; nothing is filled in.

## What was run (4K rescan, 2026-12-04)

All on CPU. Peak memory of any step 1.24 GB. The clip is filmed turning on one spot, so SfM gives good camera rotations but no usable depth; the dense fill is built from rotations plus the depth model.

1. Frames: `ffmpeg -i ..\video\video_20261203_193058.mp4 -vf "fps=4,scale=1280:-1" -q:v 2 work\frames_all\f_%04d.jpg` (290 frames). `python work\pick.py` keeps the main-room part (0-37 s) minus the blurriest 5%; the final run used the first 110 frames (0-27.5 s). Later parts are wardrobe close-ups, the bathroom (a different room) and a close-up of the bathroom door.
2. `python work\sfm.py`: pycolmap 4.2.1 SIFT (max 4000 features, 960 px, 3 threads), exhaustive matching. `python work\gmap.py`: global SfM (GLOMAP). 110/110 frames placed.
3. `python work\rotfuse.py`: Depth-Anything-V2-small (ONNX) per frame; each map is affinely fitted to a shared inverse-depth panorama around one centre, using the SfM rotations. 108/110 frames fused.
4. `python work\clean_rot.py`: re-levels on the floor plane, sets scale from a 1.5 m phone height, keeps 3 cm cells seen by 3+ frames, aligns walls to X/Z, picks the CCTV corner, writes `points.bin` (1.53 M points) and `scene.json`.
5. `python work\shots.py 4k-` writes `screenshots\4k-cctv.png`, `4k-pov.png`, `4k-orbit.png`.

## What was run (first scan, superseded)

All on CPU, peak memory well under 1.5 GB.

1. Frames: `ffmpeg -i ..\video\6091370112382673520.mp4 -vf "fps=4,scale=960:-1" -q:v 2 work\frames\f_%04d.jpg` (127 frames).
2. Camera poses: `python work\sfm.py` (run inside `work\`). pycolmap 4.2.1 (`pip install pycolmap`): SIFT, max 4000 features per frame, sequential matching, incremental mapping. Result: 120/127 frames placed, 6,909 sparse points, 0.53 px reprojection error.
3. Dense fill: `python work\fuse.py`. Depth-Anything-V2-small (ONNX, free, from [onnx-community/depth-anything-v2-small](https://huggingface.co/onnx-community/depth-anything-v2-small), `pip install onnxruntime`) gives a depth map per frame (every 2nd frame, 49 used). Each map is scaled to the real COLMAP points seen in that frame (RANSAC fit), then pushed into 3D with that frame's camera pose. Every 3D point keeps the colour of the video pixel it came from.
4. Clean + align: `python work\clean.py`. Keeps only 3 cm cells that 3 or more different frames agree on (removes floaters), finds the floor, turns Y up, lines walls up with X/Z, picks the CCTV corner, and writes `points.bin` (427k points, 16 bytes each: xyz float32 + rgb) and `scene.json`.
5. Screenshots: `python work\shots.py` (headless Chromium via Playwright) writes `screenshots\cctv.png`, `pov.png`, `orbit.png`.

Download the model before step 3: `Invoke-WebRequest https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx -OutFile work\da2s.onnx`.

Frames, the COLMAP database, the sparse model, depth files and the model were deleted after the build; only the scripts stay in `work\`.

## Known weak spots

4K rescan: the upper walls (up to about 2.4 m) and the far side are now in the scan. Still missing: the ceiling (the clip never points up at it) and the door top (seen in the video, but the door wall did not fuse). Scale is still a guess from the 1.5 m phone height. Walls are soft and thick (2-3 cm cells from depth guesses, not measured). The list below is for the first scan.

- **Upper walls and ceiling are missing.** The phone looked down most of the time, so almost nothing above ~1.6 m was seen. The CCTV camera floats above the scan for that reason.
- **Scale is a guess.** No object was measured. The scan assumes the phone was held 1.5 m above the floor. Sizes can be off by ±20%.
- **The phone barely moved.** Most of the clip is turning on the spot near one corner, so far walls and the second bed (red plaid, right side) are thin and stripy.
- **Red strings** show up as faint red specks, not clean lines. **Laptop screen** colours are wrong (it was glowing).
- Some motion-blurred frames make soft, smeared edges around the desk.
- The dense fill comes from a depth-guessing model checked against real feature points. It is good for shape, not for exact measurement.

## Redo it with a better video

1. Film 1–2 minutes in 4K (or 1080p), slow and steady. Remove the red strings and turn off the laptop screen.
2. Walk the whole room, not just turn. Cover every corner, the door, and tilt up to the ceiling and down to the floor.
3. Add a few shots from high in two corners, like a CCTV camera would see.
4. Put a known-size object in view (an A4 sheet, 29.7 cm) if you want true scale; then replace the `1.5` camera-height guess in `work\clean.py`.
5. Re-run steps 1–5 above, pointing step 1 at the new video. Keep `scale=960:-1` and `fps=4` on this machine (low memory); raise `fps` if the walk is fast.
6. On a machine with an NVIDIA GPU, a Gaussian splat (e.g. nerfstudio `splatfacto` on the same COLMAP poses) would look far more photo-real; the viewer would then need Spark or GaussianSplats3D instead of points.
