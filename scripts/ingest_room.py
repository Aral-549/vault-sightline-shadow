"""Real video -> aligned 3D room bundle (`points.bin`, `room-shell.json`, `cameras_vggt.json`, `preview.png`).

Run with gpu-env310:
  /home/h3r0-k1ll3r/Downloads/Kiroween/gpu-env310/bin/python scripts/ingest_room.py \
    --video video/6091370112382673520.mp4 --name hostel_room
"""
from __future__ import annotations

import argparse
import glob
import json
import math
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone

import numpy as np
from PIL import Image, ImageDraw

from ingest_common import (
    SEED,
    CodedError,
    StageLogger,
    extract_clusters,
    min_area_rect_yaw,
    ransac_floor,
    rot_to_up,
    update_scene_manifest,
    write_points_bin,
)

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
PARENT_HF = os.path.abspath(os.path.join(REPO, "..", "hf-cache"))
if "HF_HOME" not in os.environ and os.path.isdir(PARENT_HF):
    os.environ["HF_HOME"] = PARENT_HF


def _sharpness(path: str) -> float:
    import cv2

    g = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    if g is None:
        return 0.0
    g = cv2.resize(g, (480, 270))
    return float(cv2.Laplacian(g, cv2.CV_64F).var())


def extract_frames(video: str, n_frames: int, work_dir: str, logger: StageLogger) -> list[str]:
    shutil.rmtree(work_dir, ignore_errors=True)
    os.makedirs(work_dir, exist_ok=True)
    cmd = ["ffmpeg", "-v", "error", "-i", video, "-vf", "fps=4,scale=1024:-1", "-q:v", "2", os.path.join(work_dir, "f_%04d.jpg")]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise CodedError("SHELL_INVALID", f"ffmpeg failed: {proc.stderr.strip()}")
    files = sorted(glob.glob(os.path.join(work_dir, "f_*.jpg")))
    if len(files) < 4:
        raise CodedError("SHELL_INVALID", f"only {len(files)} frames extracted (need >= 4)")
    sharp = [_sharpness(f) for f in files]
    slots = np.array_split(np.arange(len(files)), min(n_frames, len(files)))
    picked = [files[int(s[int(np.argmax([sharp[i] for i in s]))])] for s in slots if len(s)]
    logger.log("extract", extracted=len(files), picked=len(picked), median_sharpness=round(float(np.median(sharp)), 1))
    return picked


def run_vggt(files: list[str], logger: StageLogger) -> dict[str, Any]:
    import torch
    from vggt.models.vggt import VGGT
    from vggt.utils.load_fn import load_and_preprocess_images
    from vggt.utils.pose_enc import pose_encoding_to_extri_intri

    if not torch.cuda.is_available():
        raise CodedError("SHELL_INVALID", "CUDA is required for VGGT-1B room reconstruction")

    model = VGGT.from_pretrained("facebook/VGGT-1B")
    model.track_head = None
    model.depth_head = None
    model = model.half().to("cuda").eval()
    imgs = load_and_preprocess_images(files).to("cuda").half()
    n, _, h, w = imgs.shape
    with torch.no_grad():
        agg, ps_idx = model.aggregator(imgs[None])
    model.aggregator = None
    torch.cuda.empty_cache()
    with torch.no_grad(), torch.autocast("cuda", dtype=torch.float16):
        pose_enc = model.camera_head(agg)[-1]
        ext, intr = pose_encoding_to_extri_intri(pose_enc, (h, w))
        wp, wconf = model.point_head(agg, imgs[None], ps_idx)
    out = {
        "ext": ext[0].float().cpu().numpy(),
        "intr": intr[0].float().cpu().numpy(),
        "wp": wp[0].float().cpu().numpy(),
        "wconf": wconf[0].float().cpu().numpy(),
        "imgs": imgs.float().cpu().numpy(),
        "H": int(h),
        "W": int(w),
    }
    del model, agg, imgs
    torch.cuda.empty_cache()
    logger.log("vggt", frames=n, width=int(w), height=int(h), gpu_mem_peak_mb=round(torch.cuda.max_memory_allocated() / 2**20))
    return out


def align_and_build(
    v: dict[str, Any],
    files: list[str],
    max_points: int,
    cam_height: float,
    scale_factor: float | None,
    logger: StageLogger,
) -> tuple[np.ndarray, np.ndarray, dict[str, Any], dict[str, Any]]:
    wconf = v["wconf"]
    thr = float(np.quantile(wconf.reshape(-1)[::61], 0.35))
    mask = wconf > thr
    pts_raw = v["wp"][mask].astype(np.float64)
    cols_raw = np.clip(np.transpose(v["imgs"], (0, 2, 3, 1))[mask], 0.0, 1.0)
    if len(pts_raw) < 10000:
        raise CodedError("SHELL_INVALID", f"too few confident VGGT points ({len(pts_raw)})")

    rng = np.random.default_rng(SEED)
    sel = rng.permutation(len(pts_raw))[:max_points]
    pts = pts_raw[sel].copy()
    cols_u8 = (cols_raw[sel] * 255.0).astype(np.uint8)

    # OpenCV camera-0 (+X right, +Y down, +Z forward) -> Three.js right-handed (+X right, +Y up, -Z forward), det = +1
    flip = np.diag([1.0, -1.0, -1.0])
    pts = pts @ flip.T

    # Compute mean camera-up hint from VGGT extrinsics (world_to_cam) in Three.js flipped coordinates
    cam_centers = []
    cam_ups = []
    for ext in v["ext"]:
        R_cw = ext[:3, :3]
        t_cw = ext[:3, 3]
        c_cv = -R_cw.T @ t_cw
        up_cv = -R_cw.T @ np.array([0.0, 1.0, 0.0])  # OpenCV -Y is up
        cam_centers.append(flip @ c_cv)
        cam_ups.append(flip @ up_cv)
    cam_centers = np.array(cam_centers, dtype=np.float64)
    up_hint = np.mean(cam_ups, axis=0)

    n_floor, c_floor, floor_frac = ransac_floor(pts, up_hint=up_hint)
    R_up = rot_to_up(n_floor)
    pts_up = pts @ R_up.T
    cam_centers_up = cam_centers @ R_up.T
    floor_y_up = float(np.median((pts[np.abs((pts - c_floor) @ n_floor) < 0.04] @ R_up.T)[:, 1]))

    # Metric scale
    if scale_factor is not None:
        if scale_factor <= 0:
            raise CodedError("SHELL_INVALID", "scale-factor must be > 0")
        s_metric = float(scale_factor)
        scale_basis = "MEASURED"
        scale_method = f"User-supplied metric scale factor {s_metric:.4f}."
    else:
        cam0_h = float(cam_centers_up[0, 1] - floor_y_up)
        if cam0_h < 0.15:
            # Fallback: estimate from vertical room scan height (~2.0 m)
            span_y = max(0.3, float(np.quantile(pts_up[:, 1], 0.98) - floor_y_up))
            s_metric = 2.0 / span_y
        else:
            s_metric = cam_height / cam0_h
        scale_basis = "GUESS"
        scale_method = f"Assumed initial camera height {cam_height:.2f} m above fitted floor."

    # PCA / min-area-rect horizontal wall alignment around +Y
    pts_scaled = pts_up * s_metric
    floor_y_s = floor_y_up * s_metric
    pts_scaled[:, 1] -= floor_y_s
    wall_pts = pts_scaled[pts_scaled[:, 1] > 0.12]
    yaw_align = min_area_rect_yaw(wall_pts[:, [0, 2]]) if len(wall_pts) >= 32 else 0.0
    cy, sy = math.cos(yaw_align), math.sin(yaw_align)
    R_yaw = np.array([[cy, 0.0, -sy], [0.0, 1.0, 0.0], [sy, 0.0, cy]])

    Q = pts_scaled @ R_yaw.T
    wall_q = Q[Q[:, 1] > 0.12]
    if len(wall_q) < 100:
        wall_q = Q
    x0, x1 = np.quantile(wall_q[:, 0], [0.02, 0.98])
    z0, z1 = np.quantile(wall_q[:, 2], [0.02, 0.98])
    Q[:, 0] -= float(x0)
    Q[:, 2] -= float(z0)

    W = round(float(x1 - x0), 3)
    D = round(float(z1 - z0), 3)
    if W < 0.8 or D < 0.8 or W > 20.0 or D > 20.0:
        raise CodedError("SHELL_INVALID", f"implausible aligned room size {W:.2f} x {D:.2f} m")
    y_top = float(np.quantile(Q[:, 1], 0.99))
    H = round(max(2.6, y_top + 0.15), 3)

    # Full transform from OpenCV raw VGGT -> aligned Three.js room
    R_total = R_yaw @ R_up @ flip
    t_total = np.array([-float(x0), -floor_y_s, -float(z0)], dtype=np.float64)

    # Map solved VGGT cameras into aligned room
    vggt_cams = []
    for i, fpath in enumerate(files):
        ext = v["ext"][i]
        c_raw = -ext[:3, :3].T @ ext[:3, 3]
        c_room = (s_metric * (R_total @ c_raw) + t_total).round(4).tolist()
        fwd_raw = ext[:3, :3].T @ np.array([0.0, 0.0, 1.0])
        fwd_room = R_total @ fwd_raw
        fwd_room = (fwd_room / max(1e-9, float(np.linalg.norm(fwd_room)))).round(5).tolist()
        vggt_cams.append({"file": os.path.basename(fpath), "position": c_room, "forward": fwd_room, "K": v["intr"][i].tolist()})

    furniture = extract_clusters(Q, W, D, H)

    # Default fixed CCTV corner cameras placed cleanly inside shell (0.15 m inset, clear of furniture clusters)
    cam_h = round(min(H - 0.15, max(2.2, H - 0.25)), 3)
    target = np.array([W / 2.0, 0.8, D / 2.0])
    def corner_cam(cid: str, label: str, pos: list[float]) -> dict[str, Any]:
        px, py, pz = pos
        for f in furniture:
            if f["min"][0] < px < f["max"][0] and f["min"][2] < pz < f["max"][2] and f["min"][1] < py < f["max"][1]:
                py = min(H - 0.05, max(py, f["max"][1] + 0.08))
        dv = target - np.array([px, py, pz])
        yaw = round(math.degrees(math.atan2(-dv[0], -dv[2])), 1)
        pitch = round(math.degrees(math.atan2(dv[1], math.hypot(dv[0], dv[2]))), 1)
        return {
            "id": cid, "label": label, "position": [round(px, 3), round(py, 3), round(pz, 3)],
            "yawDeg": yaw, "pitchDeg": pitch, "rollDeg": 0.0, "fovDeg": 62.0,
            "resolution": [1280, 720], "basis": "GUESS (auto corner mount inside real scan bounds)",
        }

    cameras = [
        corner_cam("cam1", "CAM 01 - near corner", [min(0.15, W * 0.1), cam_h, min(0.15, D * 0.1)]),
        corner_cam("cam2", "CAM 02 - far corner", [max(W - 0.15, W * 0.9), cam_h, max(D - 0.15, D * 0.9)]),
    ]

    margin = min(0.25, W * 0.15, D * 0.15)
    pad = 0.15
    holes = [
        [
            round(max(margin, f["min"][0] - pad), 3),
            round(max(margin, f["min"][2] - pad), 3),
            round(min(W - margin, f["max"][0] + pad), 3),
            round(min(D - margin, f["max"][2] + pad), 3),
        ]
        for f in furniture
    ]
    holes = [h for h in holes if h[2] > h[0] + 0.05 and h[3] > h[1] + 0.05]

    inside_pct = float(((Q[:, 0] >= 0) & (Q[:, 0] <= W) & (Q[:, 2] >= 0) & (Q[:, 2] <= D) & (Q[:, 1] >= 0) & (Q[:, 1] <= H)).mean())
    shell_doc = {
        "format": "vault-sightline-shadow room-shell v1",
        "units": "metres",
        "frame": "Three.js right-handed, +Y up, floor y=0",
        "yawConvention": "forward = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)); yaw 0 looks along -Z",
        "generator": {
            "script": "scripts/ingest_room.py",
            "model": "facebook/VGGT-1B",
            "framesUsed": len(files),
            "pointsKept": int(len(Q)),
            "floorInlierFraction": round(floor_frac, 3),
            "wallYawAlignDeg": round(math.degrees(yaw_align), 2),
            "vggtScale": round(s_metric, 4),
        },
        "pointsTransform": {
            "description": "points.bin is pre-aligned in room space (scale=1, R=I, t=0)",
            "scale": 1.0,
            "rotation3x3": [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            "translation": [0.0, 0.0, 0.0],
            "scaleRef": {
                "method": f"{scale_method} Applied {s_metric:.4f}x directly into points.bin.",
                "measuredDoorHeightInCloud": None,
                "factorApplied": 1.0,
                "basis": scale_basis,
            },
            "scaleUncertainty": "0% (measured)" if scale_basis == "MEASURED" else "+/-20%",
            "pointsInsideShellPercent": round(100.0 * inside_pct, 1),
        },
        "shell": {
            "size": [W, H, D],
            "min": [0, 0, 0],
            "max": [W, H, D],
            "surfaces": {"floor": {"y": 0.0}, "ceiling": {"y": H, "basis": "GUESS"}},
        },
        "furniture": furniture,
        "occluders": [],
        "cameras": cameras,
        "walkableFloor": {
            "outer": [[margin, margin], [W - margin, margin], [W - margin, D - margin], [margin, D - margin]],
            "holesRectXZ": holes,
            "basis": "derived from real height-map clusters",
        },
    }
    cameras_doc = {"width": v["W"], "height": v["H"], "frames": vggt_cams}
    logger.log("align", size=[W, H, D], scale=round(s_metric, 4), basis=scale_basis, clusters=len(furniture), inside_pct=round(100 * inside_pct, 1))
    return Q, cols_u8, shell_doc, cameras_doc


def render_preview(Q: np.ndarray, cols_u8: np.ndarray, shell_doc: dict[str, Any], path: str) -> None:
    W, _, D = shell_doc["shell"]["size"]
    SC = 220
    PAD = 30
    w, h = int(W * SC) + 2 * PAD, int(D * SC) + 2 * PAD + 28
    im = np.full((h, w, 3), 16, dtype=np.uint8)
    order = np.argsort(Q[:, 1])
    xs = (Q[order, 0] * SC + PAD).astype(int)
    zs = (Q[order, 2] * SC + PAD).astype(int)
    keep = (xs >= 0) & (xs < w) & (zs >= 0) & (zs < h - 28) & (Q[order, 1] >= -0.05)
    im[zs[keep], xs[keep]] = cols_u8[order][keep]
    img = Image.fromarray(im)
    d = ImageDraw.Draw(img)
    px = lambda x, z: (x * SC + PAD, z * SC + PAD)
    d.rectangle([*px(0, 0), *px(W, D)], outline=(94, 234, 212), width=2)
    for f in shell_doc["furniture"]:
        d.rectangle([*px(f["min"][0], f["min"][2]), *px(f["max"][0], f["max"][2])], outline=(148, 163, 184), width=1)
    for c in shell_doc["cameras"]:
        cx, cz = px(c["position"][0], c["position"][2])
        d.ellipse([cx - 5, cz - 5, cx + 5, cz + 5], fill=(250, 204, 21))
    d.text((PAD, h - 22), f"{W:.2f}m x {D:.2f}m | {len(Q):,} pts | {len(shell_doc['furniture'])} clusters", fill=(226, 232, 240))
    img.save(path)


def ingest_room(
    video: str,
    name: str,
    frames: int = 30,
    points: int = 400_000,
    cam_height: float = 1.35,
    scale_factor: float | None = None,
    scenes_dir: str | None = None,
) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
        raise CodedError("SHELL_INVALID", f"invalid scene name: {name}")
    if not os.path.isfile(video) or os.path.getsize(video) == 0:
        raise CodedError("SHELL_INVALID", f"video missing or empty: {video}")
    scenes_root = scenes_dir or os.path.join(REPO, "app", "public", "scenes")
    out_dir = os.path.join(scenes_root, name)
    work_dir = os.path.join(REPO, "room-scan", "work", f"ingest_{name}")
    os.makedirs(out_dir, exist_ok=True)
    logger = StageLogger(os.path.join(out_dir, "ingest_stages.jsonl"))
    logger.log("start", video=os.path.abspath(video), name=name, frames=frames, max_points=points)

    try:
        picked = extract_frames(video, frames, work_dir, logger)
        v = run_vggt(picked, logger)
        Q, cols_u8, shell_doc, cameras_doc = align_and_build(v, picked, points, cam_height, scale_factor, logger)

        write_points_bin(Q, cols_u8, os.path.join(out_dir, "points.bin"))
        with open(os.path.join(out_dir, "room-shell.json"), "w", encoding="utf-8") as f:
            json.dump(shell_doc, f, indent=2)
        with open(os.path.join(out_dir, "cameras_vggt.json"), "w", encoding="utf-8") as f:
            json.dump(cameras_doc, f, indent=2)
        render_preview(Q, cols_u8, shell_doc, os.path.join(out_dir, "preview.png"))

        report = {
            "id": name,
            "label": name.replace("_", " ").replace("-", " ").title(),
            "createdAt": datetime.now(timezone.utc).isoformat(),
            "video": os.path.basename(video),
            "points": int(len(Q)),
            "size": shell_doc["shell"]["size"],
            "clusters": len(shell_doc["furniture"]),
            "hasScenario": os.path.isfile(os.path.join(out_dir, "scenario.json")),
        }
        with open(os.path.join(out_dir, "ingest_report.json"), "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2)
        update_scene_manifest(scenes_root, report)
        logger.log("export", out_dir=out_dir, points=int(len(Q)), size=shell_doc["shell"]["size"])
        return report
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def main() -> None:
    ap = argparse.ArgumentParser(description="Convert a room walkthrough video into a 3D Vault Sightline Shadow scene bundle.")
    ap.add_argument("--video", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--frames", type=int, default=30)
    ap.add_argument("--points", type=int, default=400_000)
    ap.add_argument("--cam-height", type=float, default=1.35)
    ap.add_argument("--scale-factor", type=float, default=None)
    ap.add_argument("--scenes-dir", default=None)
    args = ap.parse_args()
    rep = ingest_room(
        video=args.video,
        name=args.name,
        frames=args.frames,
        points=args.points,
        cam_height=args.cam_height,
        scale_factor=args.scale_factor,
        scenes_dir=args.scenes_dir,
    )
    print(json.dumps(rep))


if __name__ == "__main__":
    try:
        main()
    except CodedError as exc:
        print(json.dumps({"error": exc.code, "message": exc.message}), file=sys.stderr)
        sys.exit(2)
