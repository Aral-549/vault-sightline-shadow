"""Local Gaussian splat for a 4 GB NVIDIA GPU (RTX 2050). Follows docs/gpu-splat-handoff.md.

Steps: pick sharp frames -> VGGT poses + points -> gsplat training -> splat.ply + side-by-side renders.
Looks only. The engine never reads the output. Holes stay holes; nothing is filled in.

Run (from repo root):  python room-scan/gpu/local_splat.py [--frames 30] [--steps 7000] [--scale 2]
Each stage writes one JSON line to room-scan/gpu/out/stages.jsonl.
"""
import argparse, glob, json, os, sys, time

import numpy as np
import torch
from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
FRAMES = os.path.join(ROOT, "frames")
OUT = os.path.join(ROOT, "out")


def log_stage(stage, **kv):
    rec = {"stage": stage, "t": round(time.time() - T0, 1), **kv}
    if torch.cuda.is_available():
        rec["gpu_mem_peak_mb"] = round(torch.cuda.max_memory_allocated() / 2**20)
    with open(os.path.join(OUT, "stages.jsonl"), "a") as f:
        f.write(json.dumps(rec) + "\n")
    print(json.dumps(rec), flush=True)


def sharpness(path):
    import cv2
    g = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    g = cv2.resize(g, (480, 270))
    return float(cv2.Laplacian(g, cv2.CV_64F).var())


def pick_frames(n, first=110):
    files = sorted(glob.glob(os.path.join(FRAMES, "f_*.jpg")))[:first]
    sharp = [sharpness(f) for f in files]
    # one sharpest frame per equal slot, so picks stay spread over the walk
    slots = np.array_split(np.arange(len(files)), n)
    picked = [files[int(s[np.argmax([sharp[i] for i in s])])] for s in slots if len(s)]
    return picked, sharp


def run_vggt(files):
    from vggt.models.vggt import VGGT
    from vggt.utils.load_fn import load_and_preprocess_images
    from vggt.utils.pose_enc import pose_encoding_to_extri_intri

    model = VGGT.from_pretrained("facebook/VGGT-1B")
    model.track_head = None   # not needed, saves video memory
    model.depth_head = None
    model = model.half().to("cuda").eval()
    imgs = load_and_preprocess_images(files).to("cuda").half()
    N, _, H, W = imgs.shape
    with torch.no_grad():
        agg, ps_idx = model.aggregator(imgs[None])
    model.aggregator = None  # free its weights before the heads run
    torch.cuda.empty_cache()
    # autocast only for the heads: they cast some tensors to float32 inside (Turing has no bf16)
    with torch.no_grad(), torch.autocast("cuda", dtype=torch.float16):
        pose_enc = model.camera_head(agg)[-1]
        ext, intr = pose_encoding_to_extri_intri(pose_enc, (H, W))
        wp, wconf = model.point_head(agg, imgs[None], ps_idx)
    out = dict(ext=ext[0].float().cpu(), intr=intr[0].float().cpu(), wp=wp[0].float().cpu(),
               wconf=wconf[0].float().cpu(), imgs=imgs.float().cpu(), H=H, W=W)
    del model, agg, imgs
    torch.cuda.empty_cache()
    return out


def write_points(pts, cols, path):
    c8 = (np.clip(cols, 0, 1) * 255).astype(np.uint8)
    d = np.zeros(len(pts), dtype=[("p", "<f4", 3), ("c", "u1", 3)])
    d["p"] = pts; d["c"] = c8
    with open(path, "wb") as f:
        f.write(f"ply\nformat binary_little_endian 1.0\nelement vertex {len(pts)}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n".encode())
        f.write(d.tobytes())


def train(files, v, pts, cols, steps, S):
    from gsplat import rasterization
    from gsplat.strategy import DefaultStrategy
    from scipy.spatial import cKDTree

    dev = "cuda"
    N, H, W = len(files), v["H"], v["W"]
    Wt, Ht = W * S, H * S
    gts = torch.stack([torch.from_numpy(np.asarray(Image.open(f).convert("RGB").resize((Wt, Ht), Image.LANCZOS)).copy())
                       for f in files])  # uint8 on CPU, moved per step to save video memory
    Ks = v["intr"].clone(); Ks[:, :2, :] *= S; Ks = Ks.to(dev)
    vm = torch.eye(4).repeat(N, 1, 1); vm[:, :3, :] = v["ext"]; vm = vm.to(dev)

    ptt = torch.from_numpy(pts).float().to(dev)
    dist, _ = cKDTree(pts).query(pts, k=4)
    sc0 = torch.from_numpy(np.log(np.clip(dist[:, 1:].mean(1), 1e-4, None))).float().to(dev)[:, None].repeat(1, 3)
    C0 = 0.28209479177387814
    params = torch.nn.ParameterDict({
        "means": torch.nn.Parameter(ptt),
        "scales": torch.nn.Parameter(sc0),
        "quats": torch.nn.Parameter(torch.nn.functional.normalize(torch.randn(len(pts), 4, device=dev), dim=-1)),
        "opacities": torch.nn.Parameter(torch.logit(torch.full((len(pts),), 0.3, device=dev))),
        "sh0": torch.nn.Parameter(((torch.from_numpy(cols).float().to(dev) - 0.5) / C0)[:, None, :]),
    })
    scene_scale = float((ptt.max(0).values - ptt.min(0).values).norm() / 2)
    lrs = {"means": 1.6e-4 * scene_scale, "scales": 5e-3, "quats": 1e-3, "opacities": 5e-2, "sh0": 2.5e-3}
    opts = {k: torch.optim.Adam([params[k]], lr=lrs[k]) for k in params}
    strat = DefaultStrategy(refine_stop_iter=int(steps * 0.6), verbose=False)
    state = strat.initialize_state(scene_scale=scene_scale)
    MAX_G = 600_000  # cap growth for 4 GB

    def render(idx):
        r, a, info = rasterization(params["means"], params["quats"], torch.exp(params["scales"]),
                                   torch.sigmoid(params["opacities"]), params["sh0"], vm[idx:idx + 1], Ks[idx:idx + 1],
                                   Wt, Ht, sh_degree=0, packed=True)
        return r[0].clamp(0, 1), info

    rng = np.random.RandomState(0)
    for step in range(steps):
        i = int(rng.randint(N))
        pred, info = render(i)
        strat.step_pre_backward(params, opts, state, step, info)
        loss = (pred - gts[i].to(dev).float() / 255).abs().mean()
        loss.backward()
        if len(params["means"]) < MAX_G:
            strat.step_post_backward(params, opts, state, step, info, packed=True)
        for o in opts.values():
            o.step(); o.zero_grad(set_to_none=True)
        if step % 500 == 0:
            log_stage("train", step=step, loss=round(float(loss), 4), gaussians=len(params["means"]))

    with torch.no_grad():
        for j, i in enumerate([0, N // 2, N - 1]):
            p, _ = render(i)
            both = torch.cat([gts[i].to(dev).float() / 255, p], 1)
            Image.fromarray((both.cpu().numpy() * 255).astype(np.uint8)).save(os.path.join(OUT, f"render_{j}.png"))
        mu = params["means"].detach().cpu().numpy(); n = len(mu)
        sh = params["sh0"].detach().cpu().numpy().reshape(n, 3)
        op = params["opacities"].detach().cpu().numpy()[:, None]
        sc = params["scales"].detach().cpu().numpy()
        q = params["quats"].detach().cpu().numpy()
        names = ["x", "y", "z", "nx", "ny", "nz", "f_dc_0", "f_dc_1", "f_dc_2", "opacity",
                 "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]
        data = np.concatenate([mu, np.zeros((n, 3)), sh, op, sc, q], 1).astype("<f4")
        with open(os.path.join(OUT, "splat.ply"), "wb") as f:
            f.write(("ply\nformat binary_little_endian 1.0\nelement vertex %d\n" % n
                     + "".join(f"property float {k}\n" for k in names) + "end_header\n").encode())
            f.write(data.tobytes())
    return n, float(loss)


def main():
    global T0
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames", type=int, default=30)
    ap.add_argument("--steps", type=int, default=7000)
    ap.add_argument("--scale", type=int, default=2, help="training size = VGGT size (518 px wide) x scale")
    ap.add_argument("--points", type=int, default=200_000)
    a = ap.parse_args()
    T0 = time.time()
    os.makedirs(OUT, exist_ok=True)
    if not torch.cuda.is_available():
        sys.exit("CUDA not available. Not running on CPU (handoff rule).")
    log_stage("start", gpu=torch.cuda.get_device_name(0), torch=torch.__version__, args=vars(a))

    files, sharp = pick_frames(a.frames)
    log_stage("pick", n=len(files), files=[os.path.basename(f) for f in files])

    v = run_vggt(files)
    log_stage("vggt", H=v["H"], W=v["W"], n=len(files))

    thr = torch.quantile(v["wconf"].flatten()[::97], 0.4)
    m = v["wconf"] > thr
    pts = v["wp"][m].numpy(); cols = v["imgs"].permute(0, 2, 3, 1)[m].numpy()
    sel = np.random.RandomState(0).permutation(len(pts))[:a.points]
    pts, cols = pts[sel], cols[sel]
    write_points(pts, cols, os.path.join(OUT, "points.ply"))
    cams = {"width": v["W"], "height": v["H"], "frames": [
        {"file": os.path.basename(f), "world_to_cam_3x4": v["ext"][i].tolist(), "K": v["intr"][i].tolist()}
        for i, f in enumerate(files)]}
    json.dump(cams, open(os.path.join(OUT, "cameras.json"), "w"))
    log_stage("points", kept=len(pts), conf_threshold=float(thr))

    n, loss = train(files, v, pts, cols, a.steps, a.scale)
    summary = {"frames_with_poses": len(files), "gaussians": n, "steps": a.steps, "scale": a.scale,
               "final_l1": round(loss, 4), "seconds": round(time.time() - T0)}
    json.dump(summary, open(os.path.join(OUT, "summary.json"), "w"), indent=1)
    log_stage("done", **summary)


if __name__ == "__main__":
    main()
