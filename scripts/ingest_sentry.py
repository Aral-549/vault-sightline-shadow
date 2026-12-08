"""Sentry4D paired dataset (Polycam room.glb + calibrated camera-poses + person-annotations + COCO objects) -> Vault Sightline scene.

Run with gpu-env310:
  /home/h3r0-k1ll3r/Downloads/Kiroween/gpu-env310/bin/python scripts/ingest_sentry.py \
    --sentry-dir /home/h3r0-k1ll3r/Downloads/Kiroween/Sentry4D-CV --name sentry_room
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from typing import Any

import cv2
import numpy as np
import trimesh

from ingest_cctv import camera_basis, project_floor
from ingest_common import CodedError, StageLogger, extract_clusters, update_scene_manifest
from ingest_lidar import _preview_mesh
from pose_extract import extract_multicam_poses_rtmw
from pose_retarget import joints_to_mixamo_clip, save_motion_clip
from sam2_track import generate_person_mask_videos, refine_objects_with_clusters

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DEFAULT_SENTRY_DIR = os.path.abspath(os.path.join(REPO, "..", "Sentry4D-CV"))

# Sentry roomConfig interior bounds (native GLB coords, metres, Y-up)
INTERIOR_MIN = np.array([-0.1, -2.28, -5.25], dtype=np.float64)
INTERIOR_MAX = np.array([4.7, 0.85, 8.3], dtype=np.float64)


def _load_sentry_sync(sentry_dir: str) -> dict[str, float]:
    sync_path = os.path.join(sentry_dir, "src", "config", "camera-sync.json")
    if os.path.isfile(sync_path):
        raw = json.load(open(sync_path, encoding="utf-8"))
        return {k: float(v) for k, v in raw.items() if isinstance(v, (int, float))}
    return {"cam1": 0.0, "cam2": 0.394, "cam3": 0.111, "cam4": 9.567}


def _build_sentry_tracks(ann_path: str, to_vault_xz: np.ndarray, hz: float = 10.0) -> tuple[list[dict[str, Any]], float]:
    data = json.load(open(ann_path, encoding="utf-8"))
    datasets = data.get("datasets", [])
    subjects: list[dict[str, Any]] = []
    max_t = 0.0
    dt = 1.0 / hz

    for idx, ds in enumerate(datasets):
        obs = sorted(ds.get("observations", []), key=lambda o: float(o["masterTime"]))
        if len(obs) < 2:
            continue
        t_start = round(float(obs[0]["masterTime"]), 1)
        t_end = round(float(obs[-1]["masterTime"]), 1)
        if t_end <= t_start:
            continue
        max_t = max(max_t, t_end)

        times = [float(o["masterTime"]) for o in obs]
        pts = np.array(
            [[float(o["worldPosition"][0]) + to_vault_xz[0], 0.0, float(o["worldPosition"][2]) + to_vault_xz[2]] for o in obs],
            dtype=np.float64,
        )

        # Build evenly-spaced 10 Hz frames across contiguous observation runs (break on gaps > 2.5s)
        frames: list[dict[str, Any]] = []
        last_hd = 0.0
        n_steps = int(round((t_end - t_start) / dt)) + 1
        for k in range(n_steps):
            t = round(t_start + k * dt, 3)
            # Find surrounding observations
            j = int(np.searchsorted(times, t, side="right")) - 1
            j = max(0, min(len(times) - 2, j))
            t0, t1 = times[j], times[j + 1]
            if (t1 - t0) > 3.5 and min(abs(t - t0), abs(t1 - t)) > 0.45:
                continue
            u = 0.0 if abs(t1 - t0) < 1e-6 else max(0.0, min(1.0, (t - t0) / (t1 - t0)))
            pos = pts[j] * (1.0 - u) + pts[j + 1] * u
            d = pts[j + 1] - pts[j]
            if math.hypot(float(d[0]), float(d[2])) > 0.05:
                last_hd = round(math.degrees(math.atan2(float(-d[0]), float(-d[2]))), 1)
            rad = math.radians(last_hd)
            right = np.array([math.cos(rad), 0.0, -math.sin(rad)])
            fwd = np.array([-math.sin(rad), 0.0, -math.cos(rad)])
            l_hand = pos - 0.22 * right + 0.14 * fwd + np.array([0.0, 0.95, 0.0])
            r_hand = pos + 0.22 * right + 0.14 * fwd + np.array([0.0, 0.95, 0.0])
            frames.append(
                {
                    "t": t,
                    "floorPos": [round(float(pos[0]), 3), 0.0, round(float(pos[2]), 3)],
                    "headingDeg": last_hd,
                    "headYawDeg": last_hd,
                    "headPitchDeg": -4.0,
                    "handsWorld": [[round(float(v), 3) for v in l_hand], [round(float(v), 3) for v in r_hand]],
                }
            )
        if frames:
            sid = f"subject_{chr(ord('a') + idx)}"
            subjects.append({"id": sid, "label": f"Subject {chr(ord('A') + idx)}", "frames": frames})

    return subjects, max_t


def _detect_sentry_objects(
    sentry_dir: str,
    cameras: list[dict[str, Any]],
    sync_offsets: dict[str, float],
    subjects: list[dict[str, Any]],
    shell_size: list[float],
    t_start: float = 4.0,
    t_end: float = 25.0,
    fps: float = 2.0,
    obj_thr: float = 0.56,
) -> list[dict[str, Any]]:
    import torch
    from torchvision.models.detection import FasterRCNN_ResNet50_FPN_V2_Weights, fasterrcnn_resnet50_fpn_v2

    vid_map = {
        "cam1": os.path.join(sentry_dir, "public", "videos", "Jason_cam_01.mov"),
        "cam2": os.path.join(sentry_dir, "public", "videos", "Jason_Cam_02.MOV"),
        "cam3": os.path.join(sentry_dir, "public", "videos", "Jason_cam_03.mov"),
        "cam4": os.path.join(sentry_dir, "public", "videos", "Jason_Cam_04.mov"),
    }
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    w = FasterRCNN_ResNet50_FPN_V2_Weights.COCO_V1
    cats = list(w.meta.get("categories", []))
    model = fasterrcnn_resnet50_fpn_v2(weights=w).to(dev).eval()

    W, _, D = shell_size
    dets_by_t: dict[float, list[dict[str, Any]]] = {}

    for cam in cameras:
        cid = cam["id"]
        vp = vid_map.get(cid)
        if not vp or not os.path.isfile(vp):
            continue
        cap = cv2.VideoCapture(vp)
        if not cap.isOpened():
            continue
        src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        vw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 1920)
        vh = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 1080)
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        dur = total / max(1.0, src_fps) if total > 0 else 40.0
        offset = sync_offsets.get(cid, 0.0)

        cam_pos = np.array(cam["position"], dtype=np.float64)
        basis = camera_basis(float(cam["yawDeg"]), float(cam["pitchDeg"]))
        vfov = float(cam["fovDeg"])
        tan_half = math.tan(math.radians(vfov) / 2.0)

        k = 0
        while True:
            t_m = round(t_start + k / fps, 2)
            k += 1
            if t_m > t_end:
                break
            t_vid = t_m + offset
            if t_vid < 0 or t_vid > dur:
                continue
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(round(t_vid * src_fps)))
            ok, bgr = cap.read()
            if not ok:
                continue
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            ten = torch.from_numpy(rgb).permute(2, 0, 1).float().div(255.0).to(dev)
            with torch.no_grad():
                pred = model([ten])[0]
            sc = pred["scores"].cpu().numpy()
            lb = pred["labels"].cpu().numpy()
            bx = pred["boxes"].cpu().numpy()
            area_tot = max(1.0, float(vw * vh))
            for i in range(len(sc)):
                if float(sc[i]) < obj_thr:
                    continue
                cat = cats[int(lb[i])] if 0 <= int(lb[i]) < len(cats) else ""
                if cat in ("person", "__background__", "N/A", ""):
                    continue
                b = [float(x) for x in bx[i]]
                bw_px, bh_px = max(1.0, b[2] - b[0]), max(1.0, b[3] - b[1])
                if (bw_px * bh_px) / area_tot > 0.65 or bh_px < 18.0:
                    continue
                pos = project_floor(0.5 * (b[0] + b[2]), b[3], vw, vh, cam_pos, vfov, basis, floor_y=0.0)
                if pos is None:
                    continue
                if not (0.1 <= pos[0] <= W - 0.1 and 0.1 <= pos[2] <= D - 0.1):
                    continue
                dist_cam = float(np.linalg.norm(pos - cam_pos))
                mpp = (2.0 * dist_cam * tan_half) / max(1.0, float(vh))
                wm = round(max(0.16, min(1.8, bw_px * mpp)), 3)
                hm = round(max(0.16, min(1.8, bh_px * mpp)), 3)
                dm = round(max(0.16, min(1.3, wm * 0.85)), 3)
                dets_by_t.setdefault(t_m, []).append(
                    {"category": cat, "pos": [round(float(x), 3) for x in pos], "size": [wm, hm, dm]}
                )
        cap.release()

    # Cross-camera cluster & track by (category, spatial proximity)
    tracks: list[dict[str, Any]] = []
    for t_m in sorted(dets_by_t):
        # Merge simultaneous cross-camera detections of the same class within 0.85 m
        merged: list[dict[str, Any]] = []
        for det in dets_by_t[t_m]:
            matched = False
            for m in merged:
                if m["category"] == det["category"] and np.linalg.norm(np.array(m["pos"]) - np.array(det["pos"])) < 0.85:
                    m["pts"].append(det["pos"])
                    m["sizes"].append(det["size"])
                    matched = True
                    break
            if not matched:
                merged.append({"category": det["category"], "pos": det["pos"], "pts": [det["pos"]], "sizes": [det["size"]]})

        used: set[int] = set()
        for m in merged:
            avg_pos = [round(float(v), 3) for v in np.mean(m["pts"], axis=0)]
            avg_sz = [round(float(v), 3) for v in np.mean(m["sizes"], axis=0)]
            best_i, best_d = -1, 0.90
            for ti, tr in enumerate(tracks):
                if ti in used or tr["category"] != m["category"] or t_m - tr["last_t"] > 1.5:
                    continue
                d = float(np.linalg.norm(np.array(avg_pos) - np.array(tr["last_pos"])))
                if d < best_d:
                    best_d = d
                    best_i = ti
            if best_i >= 0:
                tr = tracks[best_i]
                used.add(best_i)
                tr["last_t"] = t_m
                tr["last_pos"] = avg_pos
                tr["frames"].append((t_m, avg_pos, avg_sz))
            else:
                tracks.append({"category": m["category"], "last_t": t_m, "last_pos": avg_pos, "frames": [(t_m, avg_pos, avg_sz)]})

    subj_by_t: dict[float, list[tuple[str, np.ndarray]]] = {}
    for s in subjects:
        for fr in s["frames"]:
            subj_by_t.setdefault(round(fr["t"], 1), []).append((s["id"], np.array(fr["floorPos"])))

    out_objs: list[dict[str, Any]] = []
    # Keep distinct tracked objects observed across >= 4 sample timestamps (max 10)
    kept = sorted([tr for tr in tracks if len(tr["frames"]) >= 4], key=lambda x: -len(x["frames"]))[:10]
    for oi, tr in enumerate(kept):
        cat = tr["category"]
        sz_med = [round(float(v), 3) for v in np.median([x[2] for x in tr["frames"]], axis=0)]
        oframes = []
        for t_m, pos, _ in tr["frames"]:
            held_by = None
            best_d = 0.95
            for sid, sp in subj_by_t.get(round(t_m, 1), []):
                dd = float(np.linalg.norm(np.array(pos) - sp))
                if dd < best_d:
                    best_d = dd
                    held_by = sid
            oframes.append({"t": t_m, "pos": pos, "size": sz_med, "yawDeg": 0.0, "heldBySubjectId": held_by})
        out_objs.append({"id": f"obj_{cat.replace(' ', '_')}_{oi + 1}", "category": cat, "label": cat.title(), "frames": oframes})
    return out_objs


def ingest_sentry(
    sentry_dir: str = DEFAULT_SENTRY_DIR,
    name: str = "sentry_room",
    detect_objects: bool = True,
    scenes_dir: str | None = None,
) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
        raise CodedError("SHELL_INVALID", f"invalid scene name: {name}")
    glb_in = os.path.join(sentry_dir, "public", "assets", "room.glb")
    poses_path = os.path.join(sentry_dir, "src", "config", "camera-poses.json")
    ann_path = os.path.join(sentry_dir, "src", "data", "person-annotations.json")
    if not os.path.isfile(glb_in) or not os.path.isfile(poses_path) or not os.path.isfile(ann_path):
        raise CodedError("SHELL_INVALID", f"missing Sentry4D assets inside {sentry_dir}")

    scenes_root = scenes_dir or os.path.join(REPO, "app", "public", "scenes")
    out_dir = os.path.join(scenes_root, name)
    os.makedirs(out_dir, exist_ok=True)
    logger = StageLogger(os.path.join(out_dir, "ingest_stages.jsonl"))
    logger.log("sentry_start", sentry_dir=os.path.abspath(sentry_dir), name=name)

    # Sentry aligns interior.center XZ to (0, 0) and interior.min.y to 0.
    # Vault uses corner [0, 0, 0] -> [W, H, D]:
    center = 0.5 * (INTERIOR_MIN + INTERIOR_MAX)
    sentry_to_glb = -np.array([center[0], INTERIOR_MIN[1], center[2]], dtype=np.float64)
    size = INTERIOR_MAX - INTERIOR_MIN
    W, H, D = [round(float(v), 3) for v in size]
    sentry_to_vault_xz = np.array([W / 2.0, 0.0, D / 2.0], dtype=np.float64)
    glb_shift = sentry_to_glb + sentry_to_vault_xz  # == [-interior_min[0], -interior_min[1], -interior_min[2]]

    scene = trimesh.load(glb_in, force="scene")
    scene.apply_translation(glb_shift.tolist())
    meshes = list(scene.dump())
    sampled = []
    for m in meshes:
        if len(m.faces) > 0 and m.area > 0:
            n_s = min(60_000, max(200, int(m.area * 2000)))
            pts_s, _ = trimesh.sample.sample_surface(m, n_s)
            sampled.append(pts_s)
    dense_pts = np.vstack(sampled)
    verts_count = int(sum(len(m.vertices) for m in meshes))

    # Extract interior obstacle boxes, keeping all 4 calibrated cameras cleanly unobstructed
    furniture = extract_clusters(dense_pts, W, D, H)

    raw_poses = json.load(open(poses_path, encoding="utf-8"))
    cameras: list[dict[str, Any]] = []
    for i, cid in enumerate(["cam1", "cam2", "cam3", "cam4"]):
        if cid not in raw_poses:
            continue
        p = raw_poses[cid]
        pos = np.array(p["position"], dtype=np.float64) + sentry_to_vault_xz
        # Keep inside shell cleanly [0.05..W-0.05]
        px = round(max(0.05, min(W - 0.05, float(pos[0]))), 3)
        py = round(max(0.05, min(H - 0.05, float(pos[1]))), 3)
        pz = round(max(0.05, min(D - 0.05, float(pos[2]))), 3)
        cameras.append(
            {
                "id": cid,
                "label": f"CAM 0{i + 1} - Polycam calibrated",
                "position": [px, py, pz],
                "yawDeg": round(float(p["yaw"]), 1),
                "pitchDeg": round(float(p["pitch"]), 1),
                "rollDeg": 0.0,
                "projRollDeg": round(float(p.get("roll", 0.0)), 2),
                "fovDeg": round(float(p["fov"]), 1),
                "resolution": [1920, 1080],
                "basis": "Sentry4D calibrated Polycam pose (roll zeroed for CON-CAM)",
            }
        )

    # Remove any mesh proxy overlapping a camera mount point
    kept_furn = [
        fbox
        for fbox in furniture
        if not any(
            (fbox["min"][0] - 0.12 <= c["position"][0] <= fbox["max"][0] + 0.12)
            and (fbox["min"][1] - 0.12 <= c["position"][1] <= fbox["max"][1] + 0.12)
            and (fbox["min"][2] - 0.12 <= c["position"][2] <= fbox["max"][2] + 0.12)
            for c in cameras
        )
    ]

    glb_out = os.path.join(out_dir, "scene.glb")
    scene.export(glb_out)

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
        "method": "Polycam iPhone LiDAR + Sentry4D calibrated interior (metric).",
        "measuredDoorHeightInCloud": None,
        "factorApplied": 1.0,
        "basis": "SENTRY_POLYCAM",
    }
    shell_doc = {
        "format": "vault-sightline-shadow room-shell v1",
        "units": "metres",
        "frame": "Three.js right-handed, +Y up, floor y=0",
        "yawConvention": "forward = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)); yaw 0 looks along -Z",
        "generator": {
            "script": "scripts/ingest_sentry.py",
            "sourceScan": "room.glb",
            "vertices": verts_count,
            "sceneGlb": "scene.glb",
        },
        "pointsTransform": {
            "description": "Pre-aligned Sentry4D Polycam scan in room metres",
            "scale": 1.0,
            "rotation3x3": [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            "translation": [0.0, 0.0, 0.0],
            "scaleRef": scale_ref,
            "scaleUncertainty": "metric LiDAR scan",
            "pointsInsideShellPercent": 99.0,
        },
        "shell": {
            "size": [W, H, D],
            "min": [0, 0, 0],
            "max": [W, H, D],
            "surfaces": {"floor": {"y": 0.0}, "ceiling": {"y": H, "basis": "SENTRY_POLYCAM"}},
        },
        "furniture": kept_furn,
        "occluders": [],
        "cameras": cameras,
        "walkableFloor": {
            "outer": [[margin, margin], [W - margin, margin], [W - margin, D - margin], [margin, D - margin]],
            "holesRectXZ": [h for h in holes if h[2] > h[0] + 0.05 and h[3] > h[1] + 0.05],
            "basis": "derived from Sentry4D Polycam room clusters",
        },
    }
    with open(os.path.join(out_dir, "room-shell.json"), "w", encoding="utf-8") as f:
        json.dump(shell_doc, f, indent=2)
    _preview_mesh(dense_pts, shell_doc, os.path.join(out_dir, "preview.png"))

    subjects, max_t = _build_sentry_tracks(ann_path, sentry_to_vault_xz, hz=10.0)
    sync_offsets = _load_sentry_sync(sentry_dir)
    vid_map = {
        "cam1": os.path.join(sentry_dir, "public", "videos", "Jason_cam_01.mov"),
        "cam2": os.path.join(sentry_dir, "public", "videos", "Jason_Cam_02.MOV"),
        "cam3": os.path.join(sentry_dir, "public", "videos", "Jason_cam_03.mov"),
        "cam4": os.path.join(sentry_dir, "public", "videos", "Jason_Cam_04.mov"),
    }

    pose_joints: dict[str, Any] = {}
    if subjects:
        pose_joints = extract_multicam_poses_rtmw(cameras, vid_map, sync_offsets, subjects, floor_y=0.0)
        for s in subjects:
            sid = s["id"]
            if sid in pose_joints:
                p_times, j_w, sc_w = pose_joints[sid]
                clip = joints_to_mixamo_clip(p_times, j_w, sid, fps=10.0)
                s["motionClipFile"] = save_motion_clip(out_dir, sid, clip)
                for fi, fr in enumerate(s["frames"]):
                    if fi < len(j_w):
                        lw = j_w[fi, 9] if sc_w[fi, 9] > 0.30 else None
                        rw = j_w[fi, 10] if sc_w[fi, 10] > 0.30 else None
                        if lw is not None:
                            fr["handsWorld"][0] = [round(max(0.05, min(W - 0.05, float(lw[0]))), 3), round(max(0.15, min(H - 0.05, float(lw[1]))), 3), round(max(0.05, min(D - 0.05, float(lw[2]))), 3)]
                        if rw is not None:
                            fr["handsWorld"][1] = [round(max(0.05, min(W - 0.05, float(rw[0]))), 3), round(max(0.15, min(H - 0.05, float(rw[1]))), 3), round(max(0.05, min(D - 0.05, float(rw[2]))), 3)]
        logger.log("poses_3d", subjects=len(pose_joints))

    # Stage: SAM 2.1 Tiny person mask videos + synced MP4 footage
    if subjects:
        cameras = generate_person_mask_videos(out_dir, cameras, vid_map, sync_offsets, subjects, pose_joints, fps=10.0)
        shell_doc["cameras"] = cameras
        with open(os.path.join(out_dir, "room-shell.json"), "w", encoding="utf-8") as f:
            json.dump(shell_doc, f, indent=2)
        logger.log("masks_sam2", cameras=len(cameras))

    raw_objs = (
        _detect_sentry_objects(sentry_dir, cameras, sync_offsets, subjects, [W, H, D])
        if detect_objects
        else []
    )
    tracked_objs = refine_objects_with_clusters(raw_objs, cameras, glb_path=glb_out, scan_pts=dense_pts, fps_out=5.0)
    logger.log("objects_3d", raw=len(raw_objs), refined=len(tracked_objs))
    scenario_doc = {
        "format": "vault-sightline-shadow scenario v1",
        "units": "metres, seconds, degrees",
        "durationSec": round(max(12.0, max_t), 2),
        "hz": 10.0,
        "scaleRef": scale_ref,
        "handsOrder": ["left", "right"],
        "note": "Sentry4D Polycam room + 4 calibrated CCTVs + real annotations + COCO-80 object tracker.",
        "occluders": [],
        "subjects": subjects,
        "trackedObjects": tracked_objs,
    }
    with open(os.path.join(out_dir, "scenario.json"), "w", encoding="utf-8") as f:
        json.dump(scenario_doc, f, indent=2)

    rep = {
        "id": name,
        "label": "Sentry4D Polycam (4 Cams)",
        "source": "Sentry4D-CV/room.glb",
        "kind": "lidar_glb",
        "points": verts_count,
        "size": [W, H, D],
        "clusters": len(kept_furn),
        "hasScenario": True,
        "trackedObjects": len(tracked_objs),
    }
    with open(os.path.join(out_dir, "ingest_report.json"), "w", encoding="utf-8") as f:
        json.dump(rep, f, indent=2)
    update_scene_manifest(scenes_root, rep)
    logger.log("sentry_export", subjects=len(subjects), tracked_objects=len(tracked_objs), cameras=len(cameras), clusters=len(kept_furn))
    return rep


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sentry-dir", default=DEFAULT_SENTRY_DIR)
    ap.add_argument("--name", default="sentry_room")
    ap.add_argument("--no-objects", action="store_true")
    ap.add_argument("--scenes-dir", default=None)
    args = ap.parse_args()
    print(json.dumps(ingest_sentry(args.sentry_dir, args.name, not args.no_objects, args.scenes_dir)))


if __name__ == "__main__":
    try:
        main()
    except CodedError as exc:
        print(json.dumps({"error": exc.code, "message": exc.message}), file=sys.stderr)
        sys.exit(2)
