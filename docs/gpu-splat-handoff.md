# GPU splat handoff

For the second laptop (NVIDIA GPU, probably an RTX 2050 with 4 GB video memory). A somewhat technical person reads it. A coding agent on that laptop follows it.

## Goal

Make a smoother 3D look of the room from the video frames, as a Gaussian splat (a cloud of soft 3D blobs). It is for looks only. The engine never reads the splat.

## Hard rules

- Do not touch `engine/`, `contracts/`, `tests/golden/`, `data/` or `app/`.
- Never invent unseen content. Parts no frame saw stay empty. No ceiling was scanned, so there is no ceiling.
- Non-biometric. No faces, gait, skin or hair. No people in the output.
- Offline at runtime. The finished splat must not need a server, sign-in or CDN.
- The scale is a guess (+/-20%) until the 2.29 m door measurement is applied. Say so in the report.
- No `.pem`, token or key goes into git. Do not paste secrets in chat.
- One heavy step at a time. Keep free system memory above 2 GB.

## Inputs

- `room-scan/gpu/frames/`: 145 JPG files, 1920 px wide. Order follows the walk.
- The original 4K video is not in git (227 MB). Do not look for it.
- Reference script: `room-scan/gpu/modal_splat.py`. It ran VGGT (camera poses and depth points) and then gsplat (the splat training) on a cloud GPU. Reuse the steps. Change the sizes for 4 GB.
- Background: `reports/rescan-4k.md` (on branch `rescan-4k` until it is merged) and `room-scan/README.md`.

## Check first

Run these and write the answers in the report.

```
nvidia-smi
python -c "import torch; print(torch.__version__, torch.version.cuda, torch.cuda.is_available())"
```

- Free video memory: read it from `nvidia-smi`. If under 3 GB, close other programs.
- Free system memory: keep above 2 GB.
- If CUDA is not available, stop and report it. Do not run on CPU.

## Plan for 4 GB video memory

1. Pick 30 to 40 sharp frames. Spread them over the first 110 of 145 frames (the main room). Frames 111 to 145 made the earlier mapping drift. Drop blurry ones (low Laplacian variance).
2. Shrink them to about 960 px wide.
3. Get camera poses. Run VGGT in small batches (for example 8 to 16 frames). If it runs out of memory, use COLMAP or GLOMAP on the same frames.
4. Train with gsplat for about 7,000 steps.
5. If it runs out of memory: use fewer steps (3,000), smaller images (640 px), or fewer frames (20). Write which fallback you used.
6. After each step, free GPU memory (`torch.cuda.empty_cache()`).

Weak spot: the camera mostly turns on one spot. The camera centres barely move, so depth from poses alone is weak (see `reports/rescan-4k.md`). Expect smeared depth and holes. Do not fill the holes. Leave them empty.

## Outputs

Put these in `room-scan/gpu/out/`:

- The `.ply` splat (`splat.ply`).
- One screenshot of a render next to its source frame.
- `reports/gpu-splat.md`: what ran, the GPU, the times, the frames used, the fallbacks, and what is missing (no ceiling, holes, guessed scale).

Do not commit files over 100 MB. If the `.ply` is too big, keep it local and say where it is.

## How to return it

1. `git switch -c gpu-splat-out` (new branch from `master`).
2. Add your files by name. Never `git add .`.
3. Commit.
4. Run `git push origin gpu-splat-out` as its own command.
5. Open a PR with `gh pr create`.
6. Do not merge your own work onto `master`. The owner merges.

Never commit `.pem` files. Check `git status --short` before each commit.

## Prompt for the coding agent

```
Read docs/gpu-splat-handoff.md in this repo and follow it exactly.
Task: build a Gaussian splat of the room from room-scan/gpu/frames/ on this laptop (NVIDIA GPU, about 4 GB video memory).
Rules: do not touch engine/, contracts/, tests/golden/, data/ or app/. Never invent unseen content. No secrets in git. One heavy step at a time. Keep free system memory above 2 GB.
Start with nvidia-smi and the torch CUDA check. Then pick 30-40 sharp frames from the first 110, shrink to about 960 px, get poses (VGGT in small batches, else COLMAP/GLOMAP), train gsplat for about 7,000 steps. Use fewer steps or smaller images on out-of-memory.
Write the splat and a screenshot to room-scan/gpu/out/ and the report to reports/gpu-splat.md.
Push a new branch with `git push origin <branch>` as its own command and open a PR. Do not merge it.
```
