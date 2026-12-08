"""NVIDIA PhysicalAI-SmartSpaces (MTMC_Tracking_2025) -> aligned 3D point cloud + calibrated CCTVs + 3D people + COCO objects.

Run with gpu-env310:
  /home/h3r0-k1ll3r/Downloads/Kiroween/gpu-env310/bin/python scripts/ingest_smartspaces.py \
    --scene-id Lab_000 --name smartspaces_lab
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import tempfile
from typing import Any

import cv2
import numpy as np
from huggingface_hub import hf_hub_download

from ingest_common import CodedError, StageLogger, extract_clusters, update_scene_manifest, write_points_bin
from ingest_lidar import _preview_mesh
from ingest_room import run_vggt
from pose_extract import extract_multicam_poses_rtmw
from pose_retarget import joints_to_mixamo_clip, save_motion_clip
from sam2_track import generate_person_mask_videos, refine_objects_with_clusters

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
HF_CACHE = os.path.abspath(os.path.join(REPO, "..", "hf-cache"))

# IsaacSim Z-up -> Three.js Y-up right-handed rotation (det = +1): (X, Z, -Y)
R_Z2Y = np.array([[1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, -1.0, 0.0]], dtype=np.float64)


def umeyama(src: np.ndarray, dst: np.ndarray) -> tuple[float, np.ndarray, np.ndarray]:
    """Fit Sim(3): dst ≈ scale * (R @ src.T).T + t for paired [N, 3] point sets."""
    assert src.shape == dst.shape and len(src) >= 3
    mu_s = src.mean(axis=0)
    mu_d = dst.mean(axis=0)
    xc = src - mu_s
    yc = dst - mu_d
    cov = (yc.T @ xc) / len(src)
    U, D, Vt = np.linalg.svd(cov)
    S = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        S[2, 2] = -1.0
    R = U @ S @ Vt
    var_s = float(np.mean(np.sum(xc**2, axis=1)))
    scale = float(np.sum(D * np.diag(S)) / max(1e-9, var_s))
    t = mu_d - scale * (R @ mu_s)
    return scale, R, t


def _project_floor_with_matrix(
    u: float, v: float, K: np.ndarray, E_cw: np.ndarray
) -> np.ndarray | None:
    """Backproject pixel (u, v) using 3x3 K and 3x4 [R|t] extrinsic to IsaacSim Z=0 floor in Three.js Y-up."""
    R = E_cw[:3, :3]
    t = E_cw[:3, 3]
    cam_isaac = -R.T @ t
    # Pixel ray in camera frame (fx, fy, cx, cy)
    ray_cam = np.linalg.inv(K) @ np.array([u, v, 1.0], dtype=np.float64)
    ray_isaac = R.T @ ray_cam
    if abs(float(ray_isaac[2])) < 1e-4:
        return None
    s = -float(cam_isaac[2]) / float(ray_isaac[2])
    if s <= 0.1 or s > 60.0:
        return None
    p_isaac = cam_isaac + s * ray_isaac
    p_isaac[2] = 0.0
    return R_Z2Y @ p_isaac


def ingest_smartspaces(
    scene_id: str = "Lab_000",
    split: str = "val",
    name: str = "smartspaces_lab",
    max_sec: float = 25.0,
    max_points: int = 300_000,
    detect_objects: bool = True,
    scenes_dir: str | None = None,
) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
        raise CodedError("SHELL_INVALID", f"invalid scene name: {name}")

    prefix = f"MTMC_Tracking_2025/{split}/{scene_id}"
    cal_path = hf_hub_download("nvidia/PhysicalAI-SmartSpaces", f"{prefix}/calibration.json", repo_type="dataset", cache_dir=HF_CACHE, local_files_only=True)
    gt_path = hf_hub_download("nvidia/PhysicalAI-SmartSpaces", f"{prefix}/ground_truth.json", repo_type="dataset", cache_dir=HF_CACHE, local_files_only=True)
    cal = json.load(open(cal_path, encoding="utf-8"))
    gt = json.load(open(gt_path, encoding="utf-8"))

    scenes_root = scenes_dir or os.path.join(REPO, "app", "public", "scenes")
    out_dir = os.path.join(scenes_root, name)
    os.makedirs(out_dir, exist_ok=True)
    logger = StageLogger(os.path.join(out_dir, "ingest_stages.jsonl"))
    logger.log("smartspaces_start", scene_id=scene_id, split=split, name=name)

    sensors = cal.get("sensors", [])
    vid_sensors = []
    vid_paths: dict[str, str] = {}
    for s in sensors:
        sid = s["id"]
        try:
            vp = hf_hub_download("nvidia/PhysicalAI-SmartSpaces", f"{prefix}/videos/{sid}.mp4", repo_type="dataset", cache_dir=HF_CACHE, local_files_only=True)
            if os.path.isfile(vp):
                vid_sensors.append(s)
                vid_paths[sid] = vp
        except Exception:
            pass
    if len(vid_sensors) < 3:
        raise CodedError("CAMERA_INVALID", f"need >= 3 cached camera videos for VGGT alignment, found {len(vid_sensors)}")

    # Extract 2 keyframes (t=0, t=6s) per cached camera -> 8 multi-view images
    with tempfile.TemporaryDirectory() as td:
        keyfiles = []
        key_cam_centers = []
        for s in vid_sensors:
            sid = s["id"]
            E = np.asarray(s["extrinsicMatrix"], dtype=np.float64)
            c_three = R_Z2Y @ (-E[:3, :3].T @ E[:3, 3])
            cap = cv2.VideoCapture(vid_paths[sid])
            fps_v = cap.get(cv2.CAP_PROP_FPS) or 30.0
            for fi, t_samp in enumerate([0.0, 6.0]):
                cap.set(cv2.CAP_PROP_POS_FRAMES, int(round(t_samp * fps_v)))
                ok, bgr = cap.read()
                if ok:
                    out_img = os.path.join(td, f"{sid}_{fi}.jpg")
                    cv2.imwrite(out_img, bgr)
                    keyfiles.append(out_img)
                    key_cam_centers.append(c_three)
            cap.release()

        v = run_vggt(keyfiles, logger)

    # Align VGGT predicted centers to known calibrated Three.js camera centers via Umeyama Sim(3)
    c_vggt = []
    for ext in v["ext"]:
        c_vggt.append(-ext[:3, :3].T @ ext[:3, 3])
    c_vggt_arr = np.asarray(c_vggt, dtype=np.float64)
    c_true_arr = np.asarray(key_cam_centers, dtype=np.float64)
    scale_u, R_u, t_u = umeyama(c_vggt_arr, c_true_arr)
    rms = float(np.sqrt(np.mean(np.sum((scale_u * (c_vggt_arr @ R_u.T) + t_u - c_true_arr) ** 2, axis=1))))
    logger.log("umeyama_align", scale=round(scale_u, 4), rms_cam_m=round(rms, 3))

    wconf = v["wconf"]
    thr = float(np.quantile(wconf.reshape(-1)[::41], 0.30))
    mask = wconf > thr
    pts_raw = v["wp"][mask].astype(np.float64)
    cols_raw = np.clip(np.transpose(v["imgs"], (0, 2, 3, 1))[mask], 0.0, 1.0)
    rng = np.random.default_rng(42)
    sel = rng.permutation(len(pts_raw))[:max_points]
    pts_three = scale_u * (pts_raw[sel] @ R_u.T) + t_u
    cols_u8 = (cols_raw[sel] * 255.0).astype(np.uint8)

    # Collect calibrated Three.js cameras (only those we downloaded or all 10 sensors if inside reasonable span)
    cams_three: list[dict[str, Any]] = []
    for s in vid_sensors:
        E = np.asarray(s["extrinsicMatrix"], dtype=np.float64)
        K = np.asarray(s["intrinsicMatrix"], dtype=np.float64)
        pos_three = R_Z2Y @ (-E[:3, :3].T @ E[:3, 3])
        fwd_three = R_Z2Y @ E[2, :3]
        fwd_three /= max(1e-9, float(np.linalg.norm(fwd_three)))
        pitch = round(math.degrees(math.asin(max(-1.0, min(1.0, float(fwd_three[1]))))), 1)
        yaw = round(math.degrees(math.atan2(float(-fwd_three[0]), float(-fwd_three[2]))), 1)
        attrs = {a["name"]: a["value"] for a in s.get("attributes", []) if isinstance(a, dict)}
        vw = int(float(attrs.get("frameWidth", 1920)))
        vh = int(float(attrs.get("frameHeight", 1080)))
        vfov = round(2.0 * math.degrees(math.atan(vh / (2.0 * float(K[1, 1])))), 1)
        cams_three.append(
            {
                "id": s["id"],
                "label": s["id"].replace("Camera_", "CAM "),
                "pos_three": pos_three,
                "yawDeg": yaw,
                "pitchDeg": pitch,
                "fovDeg": vfov,
                "resolution": [vw, vh],
                "K": K,
                "E": E,
            }
        )

    # Collect subject 3D trajectories from ground_truth.json (0 .. max_sec @ 10 Hz)
    step = 3
    subj_map: dict[int, list[dict[str, Any]]] = {}
    max_f = int(round(max_sec * 30.0))
    gt_pts_three = []
    for f_idx in range(0, max_f + 1, step):
        t_sec = round(f_idx / 30.0, 3)
        recs = gt.get(str(f_idx), [])
        for r in recs:
            if r.get("object type") != "Person":
                continue
            oid = int(r["object id"])
            loc = np.asarray(r["3d location"], dtype=np.float64)
            p_three = R_Z2Y @ loc
            gt_pts_three.append(p_three)
            subj_map.setdefault(oid, []).append({"t": t_sec, "p_three": p_three, "rot_z": float(r.get("3d bounding box rotation", [0, 0, 0])[2])})

    # Determine unified room XZ bounds covering cameras, gt subjects, and confident scan points
    cloud_x0, cloud_x1 = float(np.quantile(pts_three[:, 0], 0.02)), float(np.quantile(pts_three[:, 0], 0.98))
    cloud_z0, cloud_z1 = float(np.quantile(pts_three[:, 2], 0.02)), float(np.quantile(pts_three[:, 2], 0.98))
    all_x = [c["pos_three"][0] for c in cams_three] + [p[0] for p in gt_pts_three]
    all_z = [c["pos_three"][2] for c in cams_three] + [p[2] for p in gt_pts_three]
    min_x = min([cloud_x0] + all_x) - 0.5
    max_x = max([cloud_x1] + all_x) + 0.5
    min_z = min([cloud_z0] + all_z) - 0.5
    max_z = max([cloud_z1] + all_z) + 0.5
    max_y = max([3.5] + [c["pos_three"][1] + 0.25 for c in cams_three])

    shift = np.array([-min_x, 0.0, -min_z], dtype=np.float64)
    W = round(max_x - min_x, 3)
    H = round(max_y, 3)
    D = round(max_z - min_z, 3)

    # Filter points inside shell cleanly
    pts_shifted = pts_three + shift
    keep_mask = (
        (pts_shifted[:, 0] >= 0.0) & (pts_shifted[:, 0] <= W)
        & (pts_shifted[:, 1] >= -0.05) & (pts_shifted[:, 1] <= H)
        & (pts_shifted[:, 2] >= 0.0) & (pts_shifted[:, 2] <= D)
    )
    pts_final = pts_shifted[keep_mask]
    cols_final = cols_u8[keep_mask]
    pts_final[:, 1] = np.clip(pts_final[:, 1], 0.0, H)

    furniture = extract_clusters(pts_final, W, D, H)
    cameras_out = []
    for c in cams_three:
        p = c["pos_three"] + shift
        cameras_out.append(
            {
                "id": c["id"],
                "label": c["label"],
                "position": [round(float(p[0]), 3), round(float(p[1]), 3), round(float(p[2]), 3)],
                "yawDeg": c["yawDeg"],
                "pitchDeg": c["pitchDeg"],
                "rollDeg": 0.0,
                "fovDeg": c["fovDeg"],
                "resolution": c["resolution"],
                "basis": "PhysicalAI-SmartSpaces calibrated extrinsicMatrix (metric)",
            }
        )

    # Clear any scan proxy cluster colliding with ceiling/corner mounted cameras
    kept_furn = [
        fbox
        for fbox in furniture
        if not any(
            (fbox["min"][0] - 0.15 <= c["position"][0] <= fbox["max"][0] + 0.15)
            and (fbox["min"][1] - 0.15 <= c["position"][1] <= fbox["max"][1] + 0.15)
            and (fbox["min"][2] - 0.15 <= c["position"][2] <= fbox["max"][2] + 0.15)
            for c in cameras_out
        )
    ]

    write_points_bin(pts_final, cols_final, os.path.join(out_dir, "points.bin"))

    margin = 0.25
    pad = 0.12
    holes = [
        [
            round(max(margin, f["min"][0] - pad), 3),
            round(max(margin, f["min"][2] - pad), 3),
            round(min(W - margin, f["max"][0] + pad), 3),
            round(min(D - margin, f["max"][2] + pad), 3),
        ]
        for f in kept_furn
    ]
    scale_ref = {
        "method": "PhysicalAI-SmartSpaces metric calibration + VGGT Sim(3) camera alignment.",
        "measuredDoorHeightInCloud": None,
        "factorApplied": 1.0,
        "basis": "SMARTSPACES_METRIC",
    }
    shell_doc = {
        "format": "vault-sightline-shadow room-shell v1",
        "units": "metres",
        "frame": "Three.js right-handed, +Y up, floor y=0",
        "yawConvention": "forward = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)); yaw 0 looks along -Z",
        "generator": {
            "script": "scripts/ingest_smartspaces.py",
            "sourceScan": f"{split}/{scene_id}",
            "points": int(len(pts_final)),
            "vggtScale": round(scale_u, 4),
            "umeyamaRmsM": round(rms, 3),
        },
        "pointsTransform": {
            "description": "Pre-aligned points.bin in room metres",
            "scale": 1.0,
            "rotation3x3": [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            "translation": [0.0, 0.0, 0.0],
            "scaleRef": scale_ref,
            "scaleUncertainty": "metric calibration",
            "pointsInsideShellPercent": 100.0,
        },
        "shell": {
            "size": [W, H, D],
            "min": [0, 0, 0],
            "max": [W, H, D],
            "surfaces": {"floor": {"y": 0.0}, "ceiling": {"y": H, "basis": "SMARTSPACES_METRIC"}},
        },
        "furniture": kept_furn,
        "occluders": [],
        "cameras": cameras_out,
        "walkableFloor": {
            "outer": [[margin, margin], [W - margin, margin], [W - margin, D - margin], [margin, D - margin]],
            "holesRectXZ": [h for h in holes if h[2] > h[0] + 0.05 and h[3] > h[1] + 0.05],
            "basis": "derived from Lab_000 aligned point cloud",
        },
    }
    with open(os.path.join(out_dir, "room-shell.json"), "w", encoding="utf-8") as f:
        json.dump(shell_doc, f, indent=2)
    _preview_mesh(pts_final, shell_doc, os.path.join(out_dir, "preview.png"))

    # Convert 3D People -> scenario subjects
    subjects = []
    for idx, oid in enumerate(sorted(subj_map.keys())[:6]):
        frs_raw = subj_map[oid]
        out_frames = []
        last_hd = 0.0
        for fi, item in enumerate(frs_raw):
            p = item["p_three"] + shift
            j0 = max(0, fi - 2)
            j1 = min(len(frs_raw) - 1, fi + 2)
            p0 = frs_raw[j0]["p_three"] + shift
            p1 = frs_raw[j1]["p_three"] + shift
            dx, dz = float(p1[0] - p0[0]), float(p1[2] - p0[2])
            if math.hypot(dx, dz) > 0.05:
                last_hd = round(math.degrees(math.atan2(-dx, -dz)), 1)
            rad = math.radians(last_hd)
            right = np.array([math.cos(rad), 0.0, -math.sin(rad)])
            fwd = np.array([-math.sin(rad), 0.0, -math.cos(rad)])
            fp = [round(float(p[0]), 3), 0.0, round(float(p[2]), 3)]
            lh = [round(float(v), 3) for v in (np.array(fp) - 0.22 * right + 0.14 * fwd + np.array([0.0, 0.95, 0.0]))]
            rh = [round(float(v), 3) for v in (np.array(fp) + 0.22 * right + 0.14 * fwd + np.array([0.0, 0.95, 0.0]))]
            out_frames.append(
                {
                    "t": item["t"],
                    "floorPos": fp,
                    "headingDeg": last_hd,
                    "headYawDeg": last_hd,
                    "headPitchDeg": -5.0,
                    "handsWorld": [lh, rh],
                }
            )
        subjects.append({"id": f"subject_{oid}", "label": f"Person {oid}", "frames": out_frames})

    # Detect open-vocabulary COCO-80 objects across the synced lab cameras
    tracked_objs: list[dict[str, Any]] = []
    if detect_objects:
        import torch
        from torchvision.models.detection import FasterRCNN_ResNet50_FPN_V2_Weights, fasterrcnn_resnet50_fpn_v2

        dev = "cuda" if torch.cuda.is_available() else "cpu"
        w = FasterRCNN_ResNet50_FPN_V2_Weights.COCO_V1
        cats = list(w.meta.get("categories", []))
        det_model = fasterrcnn_resnet50_fpn_v2(weights=w).to(dev).eval()
        dets_by_t: dict[float, list[dict[str, Any]]] = {}

        for c in cams_three:
            sid = c["id"]
            cap = cv2.VideoCapture(vid_paths[sid])
            fps_v = cap.get(cv2.CAP_PROP_FPS) or 30.0
            vw, vh = c["resolution"]
            K, E = c["K"], c["E"]
            tan_half = math.tan(math.radians(c["fovDeg"]) / 2.0)
            cam_p = c["pos_three"] + shift
            t_cur = 0.0
            while t_cur <= min(max_sec, 18.0):
                cap.set(cv2.CAP_PROP_POS_FRAMES, int(round(t_cur * fps_v)))
                ok, bgr = cap.read()
                if not ok:
                    break
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                ten = torch.from_numpy(rgb).permute(2, 0, 1).float().div(255.0).to(dev)
                with torch.no_grad():
                    pred = det_model([ten])[0]
                sc = pred["scores"].cpu().numpy()
                lb = pred["labels"].cpu().numpy()
                bx = pred["boxes"].cpu().numpy()
                area_tot = max(1.0, float(vw * vh))
                for i in range(len(sc)):
                    if float(sc[i]) < 0.56:
                        continue
                    cat = cats[int(lb[i])] if 0 <= int(lb[i]) < len(cats) else ""
                    if cat in ("person", "__background__", "N/A", ""):
                        continue
                    b = [float(x) for x in bx[i]]
                    bw_px, bh_px = max(1.0, b[2] - b[0]), max(1.0, b[3] - b[1])
                    if (bw_px * bh_px) / area_tot > 0.65 or bh_px < 18.0:
                        continue
                    p_loc = _project_floor_with_matrix(0.5 * (b[0] + b[2]), b[3], K, E)
                    if p_loc is None:
                        continue
                    p_w = p_loc + shift
                    if not (0.1 <= p_w[0] <= W - 0.1 and 0.1 <= p_w[2] <= D - 0.1):
                        continue
                    dist_cam = float(np.linalg.norm(p_w - cam_p))
                    mpp = (2.0 * dist_cam * tan_half) / max(1.0, float(vh))
                    wm = round(max(0.16, min(2.0, bw_px * mpp)), 3)
                    hm = round(max(0.16, min(2.0, bh_px * mpp)), 3)
                    dm = round(max(0.16, min(1.5, wm * 0.85)), 3)
                    dets_by_t.setdefault(round(t_cur, 1), []).append(
                        {"category": cat, "pos": [round(float(x), 3) for x in p_w], "size": [wm, hm, dm]}
                    )
                t_cur += 0.5
            cap.release()
        del det_model
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

        tracks: list[dict[str, Any]] = []
        for t_m in sorted(dets_by_t):
            merged: list[dict[str, Any]] = []
            for det in dets_by_t[t_m]:
                ok_m = False
                for m in merged:
                    if m["category"] == det["category"] and np.linalg.norm(np.array(m["pos"]) - np.array(det["pos"])) < 0.9:
                        m["pts"].append(det["pos"])
                        m["sizes"].append(det["size"])
                        ok_m = True
                        break
                if not ok_m:
                    merged.append({"category": det["category"], "pos": det["pos"], "pts": [det["pos"]], "sizes": [det["size"]]})
            used: set[int] = set()
            for m in merged:
                ap = [round(float(v), 3) for v in np.mean(m["pts"], axis=0)]
                asz = [round(float(v), 3) for v in np.mean(m["sizes"], axis=0)]
                bi, bd = -1, 0.95
                for ti, tr in enumerate(tracks):
                    if ti in used or tr["category"] != m["category"] or t_m - tr["last_t"] > 1.5:
                        continue
                    d = float(np.linalg.norm(np.array(ap) - np.array(tr["last_pos"])))
                    if d < bd:
                        bd, bi = d, ti
                if bi >= 0:
                    used.add(bi)
                    tracks[bi]["last_t"] = t_m
                    tracks[bi]["last_pos"] = ap
                    tracks[bi]["frames"].append((t_m, ap, asz))
                else:
                    tracks.append({"category": m["category"], "last_t": t_m, "last_pos": ap, "frames": [(t_m, ap, asz)]})

        kept_tr = sorted([tr for tr in tracks if len(tr["frames"]) >= 4], key=lambda x: -len(x["frames"]))[:10]
        for oi, tr in enumerate(kept_tr):
            cat = tr["category"]
            sz_med = [round(float(v), 3) for v in np.median([x[2] for x in tr["frames"]], axis=0)]
            oframes = [{"t": t_m, "pos": pos, "size": sz_med, "yawDeg": 0.0, "heldBySubjectId": None} for t_m, pos, _ in tr["frames"]]
            tracked_objs.append({"id": f"obj_{cat.replace(' ', '_')}_{oi + 1}", "category": cat, "label": cat.title(), "frames": oframes})

    # Stage: Triangulated RTMW 3D human joints -> Mixamo bone tracks (Track A)
    pose_joints: dict[str, Any] = {}
    if subjects:
        pose_joints = extract_multicam_poses_rtmw(cameras_out, vid_paths, {}, subjects, floor_y=0.0)
        for s in subjects:
            sid = s["id"]
            if sid in pose_joints:
                p_times, j_w, sc_w = pose_joints[sid]
                clip = joints_to_mixamo_clip(p_times, j_w, sid, fps=10.0)
                s["motionClipFile"] = save_motion_clip(out_dir, sid, clip)
                for fi, fr in enumerate(s["frames"]):
                    if fi < len(j_w):
                        if sc_w[fi, 9] > 0.30:
                            lw = j_w[fi, 9]
                            fr["handsWorld"][0] = [round(max(0.05, min(W - 0.05, float(lw[0]))), 3), round(max(0.15, min(H - 0.05, float(lw[1]))), 3), round(max(0.05, min(D - 0.05, float(lw[2]))), 3)]
                        if sc_w[fi, 10] > 0.30:
                            rw = j_w[fi, 10]
                            fr["handsWorld"][1] = [round(max(0.05, min(W - 0.05, float(rw[0]))), 3), round(max(0.15, min(H - 0.05, float(rw[1]))), 3), round(max(0.05, min(D - 0.05, float(rw[2]))), 3)]
        logger.log("poses_3d", subjects=len(pose_joints))

    # Stage: SAM 2.1 Tiny person mask videos + synced RGB (Track B)
    if subjects:
        cameras_out = generate_person_mask_videos(out_dir, cameras_out, vid_paths, {}, subjects, pose_joints, fps=10.0)
        shell_doc["cameras"] = cameras_out
        with open(os.path.join(out_dir, "room-shell.json"), "w", encoding="utf-8") as f:
            json.dump(shell_doc, f, indent=2)
        logger.log("masks_sam2", cameras=len(cameras_out))

    # Stage: Open3D scan cluster extraction + 5 Hz Kalman smoothing (Track C)
    if tracked_objs:
        tracked_objs = refine_objects_with_clusters(tracked_objs, cameras_out, scan_pts=pts_final, fps_out=5.0)
        logger.log("objects_3d", refined=len(tracked_objs))

    scenario_doc = {
        "format": "vault-sightline-shadow scenario v1",
        "units": "metres, seconds, degrees",
        "durationSec": round(max_sec, 2),
        "hz": 10.0,
        "scaleRef": scale_ref,
        "handsOrder": ["left", "right"],
        "note": f"NVIDIA PhysicalAI-SmartSpaces {scene_id} ({len(cams_three)} CCTVs + GT people + COCO objects).",
        "occluders": [],
        "subjects": subjects,
        "trackedObjects": tracked_objs,
    }
    with open(os.path.join(out_dir, "scenario.json"), "w", encoding="utf-8") as f:
        json.dump(scenario_doc, f, indent=2)

    rep = {
        "id": name,
        "label": f"SmartSpaces {scene_id} ({len(cams_three)} Cams)",
        "source": f"nvidia/PhysicalAI-SmartSpaces/{split}/{scene_id}",
        "kind": "smartspaces_vggt",
        "points": int(len(pts_final)),
        "size": [W, H, D],
        "clusters": len(kept_furn),
        "hasScenario": True,
        "trackedObjects": len(tracked_objs),
    }
    with open(os.path.join(out_dir, "ingest_report.json"), "w", encoding="utf-8") as f:
        json.dump(rep, f, indent=2)
    update_scene_manifest(scenes_root, rep)
    logger.log("smartspaces_export", cameras=len(cameras_out), subjects=len(subjects), tracked_objects=len(tracked_objs))
    return rep


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--scene-id", default="Lab_000")
    ap.add_argument("--split", default="val")
    ap.add_argument("--name", default="smartspaces_lab")
    ap.add_argument("--max-sec", type=float, default=25.0)
    ap.add_argument("--no-objects", action="store_true")
    args = ap.parse_args()
    print(json.dumps(ingest_smartspaces(args.scene_id, args.split, args.name, args.max_sec, detect_objects=not args.no_objects)))


if __name__ == "__main__":
    try:
        main()
    except CodedError as exc:
        print(json.dumps({"error": exc.code, "message": exc.message}), file=sys.stderr)
        sys.exit(2)
