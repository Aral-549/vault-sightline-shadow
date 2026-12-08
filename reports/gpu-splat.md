# gpu-splat

Local Gaussian splat of the room, made on the second laptop. Looks only: the engine never reads it. Followed `docs/gpu-splat-handoff.md`. Not touched: `engine/`, `contracts/`, `tests/golden/`, `data/`, `app/`.

## Machine

- GPU: NVIDIA GeForce RTX 2050, 4096 MiB (3733 MiB free at start). Driver CUDA 13.4.
- Python 3.10 venv (gsplat 1.4.0 wheels exist only for cp310), torch 2.3.1+cu121, `torch.cuda.is_available()` = True.
- gsplat 1.4.0+pt23cu121 (prebuilt), VGGT from GitHub main, VGGT-1B weights from Hugging Face.

## What ran

Script: `room-scan/gpu/local_splat.py` (local copy of the steps in `modal_splat.py`, sized for 4 GB). Stage log: `room-scan/gpu/out/stages.jsonl`.

1. Frames: 30 of the first 110. The 110 were split into 30 equal slots and the sharpest frame (Laplacian variance) in each slot was kept. List in `stages.jsonl` (f_0004 ... f_0108).
2. VGGT poses and points: all 30 frames in one pass, fp16, at 518 x 294. Track and depth heads dropped. Aggregator freed before the heads ran. 45 s. Peak video memory 3140 MiB.
3. Points: confidence above the 40th percentile, 200,000 kept (random sample). `points.ply`.
4. gsplat: 7,000 steps at 1036 x 588 (2x the VGGT size), L1 loss, sh degree 0, packed mode, growth stopped at 60 % of steps. Ended with 525,378 Gaussians. About 4.7 min.
5. Total run: 328 s.

## Fallbacks used

- No step-count or image-size fallback was needed.
- Two code fixes on the way: autocast for the VGGT heads (fp16 weight vs fp32 input error), and freeing the aggregator before the heads (first try ran out of memory). Neither changes the method.
- VGGT ran in one batch of 30, not in small batches, so all poses share one frame of reference.

## Outputs (`room-scan/gpu/out/`)

| File | What |
|---|---|
| `splat.ply` | Gaussian splat, 525,378 points, 35.7 MB, standard 3DGS layout (f_dc only) |
| `points.ply` | VGGT points, 200,000, coloured |
| `cameras.json` | world-to-camera 3x4 and K for each of the 30 frames, at 518 x 294 |
| `render_0.png`, `render_1.png`, `render_2.png` | source frame (left) next to the splat render (right), first, middle and last frame |
| `summary.json`, `stages.jsonl` | numbers above |

## Not done / missing

- **Renders are from training views only.** No held-out frame was checked. Views far from the walk will look worse.
- **Soft and smeared.** The camera mostly turns on one spot, so depth from poses is weak. Fine detail (labels, string) is blurred in the render.
- **Holes are left as holes.** Nothing was filled in. Parts no frame saw stay empty.
- **No ceiling.** It was not scanned, so it is not in the splat.
- **Scale is a guess (+/-20 %).** VGGT output is in its own units. The 2.29 m door measurement was not applied. The splat is not aligned to `room-scan/points.bin` or `data/scene/`.
- **No people.** Frames show only the room.
- Not loaded into `app/` (out of scope for this handoff).
