# video_to_shell.py

## Run
```
python scripts/video_to_shell.py --video video/6091370112382673520.mp4 --out data/scene/generated/room-shell.json --theme vault [--median]
npx tsx scripts/check-shell.ts data/scene/generated/room-shell.json
```
`--out` must sit in `data/scene/generated/`. Writes there only: `room-shell.json`, `preview.png`, `README.md` (and `median.png` with `--median`).
`scripts/smoke.ts` has a fixed path, so the check is a new file, `scripts/check-shell.ts` (engine loader, then `runScenario`).

## What it does
1. ffmpeg, fps=2, width 1280, into `room-scan/work/vts-frames/`. Drops frames with Laplacian variance under 40. Keeps up to 60. Deletes the frames at the end (also on error). Result: 63 extracted, 44 sharp, 44 kept.
2. Geometry comes from the existing cloud `room-scan/points.bin` (same video, built by the scan). The frames are not used for geometry. They only give the quality count and the optional median image. Fewer than 40 sharp frames gives a warning in the JSON.
3. numpy RANSAC floor (seed 0, normal within about 10 degrees of +Y, 3 least-squares refits), floor moved to y=0. Walls from the 2% / 98% quantiles of X and Z. Ceiling 2.7 m, listed in the existing `guessed` field (no new key in loaded data). The 10 cm height map above 0.15 m gives boxes (4-connected clusters, 90th percentile height), labelled "Object N (unclassified cluster)", kind `static`, basis GUESS.
4. Scale: factor 1.0, basis GUESS, +/-20%. This matches the scenario's `scaleRef`, so the scale guard passes.
5. Errors use contract codes (`SHELL_INVALID`, `PROXY_INVALID`, `CAMERA_INVALID`). No floor, no clusters, or an odd room size stops the run. It never writes an empty room.

## Result vs current shell
| | current `room-shell.json` | generated |
|---|---|---|
| Room x, z (m) | 2.67 x 3.17 | 1.944 x 2.886 |
| Height (m) | 2.7 | 2.7 (assumed, no ceiling points) |
| Boxes | 5 (bed_a, bed_b, wardrobe, desk, chair) | 4 (obj1 bed-like 0.54 m, obj2 1.40 m, obj3 1.32 m, obj4 0.50 m) |
| Occluders | wardrobe door | none |
| Cameras | 2 (own corners) | 2, re-mounted at the same relative corners |
| Scale | 1.0 GUESS | 1.0 GUESS |
| Engine loader | ok | ok |
| `runScenario` on real scenario | ok, 2 events | `OCCLUDER_INVALID` (scenario needs `wardrobe_door`). With scenario occluders emptied in memory: ok, 2 events, Subject B has 1 `outsideRoom` range |

Why the room is smaller: the quantile walls follow the thin cloud (about 1.8 x 2.9 m, as the scan README says). The current shell was hand-sized larger.

Notes written into the JSON (`generator.notes`):
- Occluders empty: no new box overlaps the old wardrobe footprint (best IoU 0.10, needs 0.5). Tall objects within 0.3 m of a wall are treated as wall, so the wardrobe is lost. The cloud stops near 1.4 m, so it cannot be told apart.
- Both old camera mounts fall outside the new room. They were re-mounted at the same relative corner (0.12 m inset, 2.6 m high) and aimed at the room centre floor. Basis GUESS.

## Cost
Run time 1.4 s. Peak memory 254 MB (sampled every 50 ms, includes the ffmpeg child). Free memory was checked before the frame step (waits under 2.5 GB). Output is the same on a re-run (seed 0). I did not diff two runs byte for byte.

## Not done, and why
- VGGT / MASt3R: need torch and a GPU or several GB of weights. Not installed, not allowed.
- Open3D: not installed, no new pip package. numpy RANSAC instead.
- YOLO / SAM2: need torch and weights. Hinged occluders cannot come from points anyway. Furniture has no semantic class.
- Rebuilding the cloud from the video (pycolmap): skipped. The cloud already exists and the run stays at about 1 s.
- Wall yaw alignment: scan axes are used as they are.
- Coverage numbers (`coverageCheck`): not copied. The engine computes coverage.
- Golden tests not run (no engine, contract or test file touched). No git commands run.

## Files
`scripts/video_to_shell.py`, `scripts/check-shell.ts`, `data/scene/generated/{room-shell.json,preview.png,README.md}`, this report. Helper `room-scan/work/peak.py` measures memory (git-ignored folder).
