"""VGGT poses + gsplat Gaussian splat on Modal. Frames in volume 'vault-frames', results in /vol/out.
Run: python -m modal run modal_splat.py   (profile via MODAL_PROFILE)
"""
import modal

app = modal.App("vault-gpu-scan")
vol = modal.Volume.from_name("vault-frames", create_if_missing=True)

image = (
    modal.Image.from_registry("nvidia/cuda:12.1.1-devel-ubuntu22.04", add_python="3.11")
    .apt_install("git", "libgl1", "libglib2.0-0", "ninja-build")
    .pip_install("torch==2.3.1", "torchvision==0.18.1", index_url="https://download.pytorch.org/whl/cu121")
    .pip_install("numpy<2", "scipy", "pillow", "huggingface_hub", "safetensors", "einops", "opencv-python-headless")
    .pip_install("git+https://github.com/facebookresearch/vggt.git")
    .pip_install("gsplat==1.4.0", extra_index_url="https://docs.gsplat.studio/whl/pt23cu121")
    .env({"TORCH_CUDA_ARCH_LIST": "7.5;8.6", "HF_HOME": "/vol/hf"})
)

STRIDE = 2        # shortcut: every 2nd frame for VGGT (T4 memory); use all frames on a bigger GPU
STEPS = 7000


@app.function(image=image, gpu="T4", timeout=6000, volumes={"/vol": vol})
def run():
    import glob, json, os, time
    import numpy as np, torch
    from PIL import Image

    t0 = time.time()
    out = "/vol/out"
    os.makedirs(out, exist_ok=True)
    files = sorted(glob.glob("/vol/**/f_*.jpg", recursive=True))[::STRIDE]
    print("frames used:", len(files), flush=True)
    dev = "cuda"

    # ---- VGGT poses ----
    from vggt.models.vggt import VGGT
    from vggt.utils.load_fn import load_and_preprocess_images
    from vggt.utils.pose_enc import pose_encoding_to_extri_intri
    model = VGGT.from_pretrained("facebook/VGGT-1B").to(dev).eval().half()
    imgs = load_and_preprocess_images(files).to(dev).half()  # N,3,H,W in 0..1
    N, _, H, W = imgs.shape
    print("vggt input", imgs.shape, flush=True)
    with torch.no_grad():
        agg, ps_idx = model.aggregator(imgs[None])
        pose_enc = model.camera_head(agg)[-1]
        ext, intr = pose_encoding_to_extri_intri(pose_enc, (H, W))
        wp, wconf = model.point_head(agg, imgs[None], ps_idx)
    ext = ext[0].float().cpu(); intr = intr[0].float().cpu()
    wp = wp[0].float().cpu(); wconf = wconf[0].float().cpu()
    imgs_f = imgs.float().cpu()
    del model, agg
    torch.cuda.empty_cache()
    print("vggt done", time.time() - t0, flush=True)

    # ---- points ----
    thr = torch.quantile(wconf.flatten()[::97], 0.4)
    m = wconf > thr
    pts = wp[m].numpy()
    cols = imgs_f.permute(0, 2, 3, 1)[m].numpy()
    sel = np.random.RandomState(0).permutation(len(pts))[:400000]
    pts, cols = pts[sel], cols[sel]

    c8 = (np.clip(cols, 0, 1) * 255).astype(np.uint8)
    with open(f"{out}/points.ply", "wb") as f:
        f.write(f"ply\nformat binary_little_endian 1.0\nelement vertex {len(pts)}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n".encode())
        d = np.zeros(len(pts), dtype=[("p", "<f4", 3), ("c", "u1", 3)])
        d["p"] = pts; d["c"] = c8
        f.write(d.tobytes())
    cams = {"width": W, "height": H, "frames": []}
    for i, fn in enumerate(files):
        cams["frames"].append({"file": os.path.basename(fn), "world_to_cam_3x4": ext[i].tolist(), "K": intr[i].tolist()})
    json.dump(cams, open(f"{out}/cameras.json", "w"))
    vol.commit()

    # ---- gsplat training at 2x VGGT resolution ----
    from gsplat import rasterization
    from gsplat.strategy import DefaultStrategy
    from scipy.spatial import cKDTree
    S = 2
    Wt, Ht = W * S, H * S
    gts = torch.stack([torch.from_numpy(np.asarray(Image.open(f).convert("RGB").resize((Wt, Ht), Image.LANCZOS)).copy()).float() / 255 for f in files]).to(dev)
    Ks = intr.clone(); Ks[:, :2, :] *= S; Ks = Ks.to(dev)
    vm = torch.eye(4).repeat(N, 1, 1); vm[:, :3, :] = ext; vm = vm.to(dev)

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
    strat = DefaultStrategy(refine_stop_iter=int(STEPS * 0.6), verbose=False)
    state = strat.initialize_state(scene_scale=scene_scale)

    def render(idx):
        r, a, info = rasterization(params["means"], params["quats"], torch.exp(params["scales"]),
                                   torch.sigmoid(params["opacities"]), params["sh0"], vm[idx:idx + 1], Ks[idx:idx + 1],
                                   Wt, Ht, sh_degree=0, packed=False)
        return r[0].clamp(0, 1), info

    for step in range(STEPS):
        i = int(np.random.randint(N))
        pred, info = render(i)
        strat.step_pre_backward(params, opts, state, step, info)
        loss = (pred - gts[i]).abs().mean()
        loss.backward()
        strat.step_post_backward(params, opts, state, step, info)
        for o in opts.values():
            o.step(); o.zero_grad(set_to_none=True)
        if step % 500 == 0:
            print(step, float(loss), len(params["means"]), time.time() - t0, flush=True)

    # ---- outputs ----
    with torch.no_grad():
        for j, i in enumerate([0, N // 2, N - 1]):
            p, _ = render(i)
            both = torch.cat([gts[i], p], 1)
            Image.fromarray((both.cpu().numpy() * 255).astype(np.uint8)).save(f"{out}/render_{j}.png")
        mu = params["means"].detach().cpu().numpy()
        n = len(mu)
        sh = params["sh0"].detach().cpu().numpy().reshape(n, 3)
        op = params["opacities"].detach().cpu().numpy()[:, None]
        sc = params["scales"].detach().cpu().numpy()
        q = params["quats"].detach().cpu().numpy()
        names = ["x", "y", "z", "nx", "ny", "nz", "f_dc_0", "f_dc_1", "f_dc_2", "opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]
        data = np.concatenate([mu, np.zeros((n, 3)), sh, op, sc, q], 1).astype("<f4")
        with open(f"{out}/splat.ply", "wb") as f:
            f.write(("ply\nformat binary_little_endian 1.0\nelement vertex %d\n" % n + "".join(f"property float {k}\n" for k in names) + "end_header\n").encode())
            f.write(data.tobytes())
    json.dump({"frames_with_poses": N, "gaussians": n, "steps": STEPS, "seconds": time.time() - t0}, open(f"{out}/summary.json", "w"))
    vol.commit()
    print("done", n, time.time() - t0, flush=True)


@app.local_entrypoint()
def main():
    run.remote()
