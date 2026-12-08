"""Static CCTV video -> 3D tracked people `scenario.json` using Keypoint-RCNN + floor-plane ray projection.

Run with gpu-env310:
  /home/h3r0-k1ll3r/Downloads/Kiroween/gpu-env310/bin/python scripts/ingest_cctv.py \
    --video ../datasets/mixkit_cctv.mp4 --scene app/public/scenes/hostel_room --cam cam1
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
from typing import Any

import numpy as np

from ingest_common import CodedError, StageLogger, update_scene_manifest
from pose_extract import extract_monocam_poses_rtmw3d
from pose_retarget import joints_to_mixamo_clip, save_motion_clip
from sam2_track import generate_person_mask_videos, refine_objects_with_clusters

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


def camera_basis(yaw_deg: float, pitch_deg: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    y, p = math.radians(yaw_deg), math.radians(pitch_deg)
    sy, cy, sp, cp = math.sin(y), math.cos(y), math.sin(p), math.cos(p)
    forward = np.array([-sy * cp, sp, -cy * cp], dtype=np.float64)
    right = np.array([cy, 0.0, -sy], dtype=np.float64)
    up = np.array([sy * sp, cp, cy * sp], dtype=np.float64)
    return forward, right, up


def ray_for_pixel(
    u: float, v: float, w: int, h: int, v_fov_deg: float, basis: tuple[np.ndarray, np.ndarray, np.ndarray]
) -> np.ndarray:
    forward, right, up = basis
    tan_half = math.tan(math.radians(v_fov_deg) / 2.0)
    aspect = w / max(1.0, float(h))
    nx = (2.0 * u / max(1.0, float(w)) - 1.0) * aspect * tan_half
    ny = (1.0 - 2.0 * v / max(1.0, float(h))) * tan_half
    ray = forward + nx * right + ny * up
    return ray / max(1e-9, float(np.linalg.norm(ray)))


def project_floor(
    u: float, v: float, w: int, h: int, cam_pos: np.ndarray, v_fov_deg: float, basis: tuple[np.ndarray, np.ndarray, np.ndarray], floor_y: float = 0.0
) -> np.ndarray | None:
    ray = ray_for_pixel(u, v, w, h, v_fov_deg, basis)
    if ray[1] >= -0.02:
        return None
    t_hit = (floor_y - float(cam_pos[1])) / float(ray[1])
    if t_hit <= 0.1 or t_hit > 30.0:
        return None
    p = cam_pos + t_hit * ray
    p[1] = floor_y
    return p


def _iou(a: list[float], b: list[float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    ua = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1]) + max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0


def ingest_cctv(
    video: str,
    scene_dir: str,
    cam_id: str,
    fps: int = 10,
    score_thr: float = 0.7,
    max_sec: float = 30.0,
    track_objects: bool = True,
    obj_thr: float = 0.56,
) -> dict[str, Any]:
    import cv2
    import torch
    import torchvision

    if not os.path.isfile(video) or os.path.getsize(video) == 0:
        raise CodedError("SUBJECT_INVALID", f"video missing or empty: {video}")
    if fps < 1 or fps > 30:
        raise CodedError("SAMPLES_INVALID", f"fps must be 1..30 (got {fps})")
    if not (0.1 < score_thr < 0.99):
        raise CodedError("SUBJECT_INVALID", f"score-thr must be in (0.1, 0.99)")

    shell_path = os.path.join(scene_dir, "room-shell.json")
    if not os.path.isfile(shell_path):
        raise CodedError("SHELL_INVALID", f"room-shell.json missing in {scene_dir}")
    shell_doc = json.load(open(shell_path, encoding="utf-8"))
    cam = next((c for c in shell_doc.get("cameras", []) if c.get("id") == cam_id), None)
    if cam is None:
        raise CodedError("CAMERA_INVALID", f"camera {cam_id} not found in room-shell.json")
    v_fov = float(cam["fovDeg"])
    if not (0.0 < v_fov < 180.0):
        raise CodedError("CAMERA_INVALID", f"fovDeg must be in (0, 180), got {v_fov}")
    floor_y = float(shell_doc["shell"]["min"][1])

    logger = StageLogger(os.path.join(scene_dir, "cctv_stages.jsonl"))
    logger.log("start", video=os.path.abspath(video), cam_id=cam_id, fps=fps, score_thr=score_thr)

    cap = cv2.VideoCapture(video)
    if not cap.isOpened():
        raise CodedError("SUBJECT_INVALID", f"could not open video: {video}")
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    vid_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 1280)
    vid_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 720)
    duration = min(max_sec, total_frames / max(1.0, src_fps)) if total_frames > 0 else max_sec

    dev = "cuda" if torch.cuda.is_available() else "cpu"
    model = torchvision.models.detection.keypointrcnn_resnet50_fpn(weights="DEFAULT").to(dev).eval()
    obj_model = None
    coco_cats: list[str] = []
    if track_objects:
        from torchvision.models.detection import FasterRCNN_ResNet50_FPN_V2_Weights, fasterrcnn_resnet50_fpn_v2

        obj_w = FasterRCNN_ResNet50_FPN_V2_Weights.COCO_V1
        coco_cats = list(obj_w.meta.get("categories", []))
        obj_model = fasterrcnn_resnet50_fpn_v2(weights=obj_w).to(dev).eval()
    logger.log("model_loaded", device=dev, src_fps=round(src_fps, 2), size=[vid_w, vid_h], duration=round(duration, 2), track_objects=track_objects)

    cam_pos = np.array(cam["position"], dtype=np.float64)
    basis = camera_basis(float(cam["yawDeg"]), float(cam["pitchDeg"]))
    _, right_vec, _ = basis
    tan_half = math.tan(math.radians(v_fov) / 2.0)

    sample_idx = 0
    raw_dets_by_t: list[tuple[float, list[dict[str, Any]]]] = []
    raw_objs_by_t: list[tuple[float, list[dict[str, Any]]]] = []
    det_total = 0
    obj_det_total = 0
    dropped_parallel = 0

    while True:
        t_sec = round(sample_idx / fps, 3)
        if t_sec > duration + 1e-6:
            break
        frame_no = int(round(t_sec * src_fps))
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_no)
        ok, bgr = cap.read()
        if not ok:
            break
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        tensor = torch.from_numpy(rgb).permute(2, 0, 1).float().div(255.0).to(dev)
        with torch.no_grad():
            pred = model([tensor])[0]
            obj_pred = obj_model([tensor])[0] if obj_model is not None else None

        scores = pred["scores"].cpu().numpy()
        labels = pred["labels"].cpu().numpy()
        boxes = pred["boxes"].cpu().numpy()
        kpts = pred["keypoints"].cpu().numpy()  # [N, 17, 3] (x, y, vis_score)

        frame_dets: list[dict[str, Any]] = []
        for idx in range(len(scores)):
            if int(labels[idx]) != 1 or float(scores[idx]) < score_thr:
                continue
            bx = [float(x) for x in boxes[idx]]
            kp = kpts[idx]
            # Foot pixel: ankles (15, 16) if visible, else bottom-center of bounding box
            ank_pts = [kp[k][:2] for k in (15, 16) if kp[k][2] > 0.35]
            if len(ank_pts) == 2:
                fu, fv = float((ank_pts[0][0] + ank_pts[1][0]) * 0.5), float((ank_pts[0][1] + ank_pts[1][1]) * 0.5)
            elif len(ank_pts) == 1:
                fu, fv = float(ank_pts[0][0]), float(ank_pts[0][1])
            else:
                fu, fv = 0.5 * (bx[0] + bx[2]), bx[3]

            floor_pos = project_floor(fu, fv, vid_w, vid_h, cam_pos, v_fov, basis, floor_y=floor_y)
            if floor_pos is None:
                dropped_parallel += 1
                continue

            dist_cam = float(np.linalg.norm(floor_pos - cam_pos))
            m_per_px = (2.0 * dist_cam * tan_half) / max(1.0, float(vid_h))
            sh_pts = [kp[k][:2] for k in (5, 6) if kp[k][2] > 0.35]
            sh_mid = np.mean(sh_pts, axis=0) if sh_pts else np.array([fu, 0.5 * (bx[1] + bx[3])])

            def lift_hand(k_idx: int, side_sign: float) -> list[float]:
                if kp[k_idx][2] > 0.35:
                    du = float(kp[k_idx][0] - sh_mid[0]) * m_per_px
                    dv = float(sh_mid[1] - kp[k_idx][1]) * m_per_px
                    hp = floor_pos + du * right_vec + np.array([0.0, max(0.2, min(2.0, 1.35 + dv)), 0.0])
                    return [round(float(x), 3) for x in hp]
                hp = floor_pos + (side_sign * 0.22) * right_vec + np.array([0.0, 0.90, 0.0])
                return [round(float(x), 3) for x in hp]

            # Head yaw estimate from nose vs shoulder midpoint
            head_rel = 0.0
            if kp[0][2] > 0.35 and sh_pts:
                head_rel = float(np.clip((kp[0][0] - sh_mid[0]) / max(15.0, (bx[2] - bx[0]) * 0.4), -1.0, 1.0))

            frame_dets.append(
                {
                    "bbox": bx,
                    "floorPos": [round(float(x), 3) for x in floor_pos],
                    "handsWorld": [lift_hand(9, -1.0), lift_hand(10, 1.0)],
                    "headOffsetDeg": round(-head_rel * 45.0, 1),
                }
            )
            det_total += 1

        frame_objs: list[dict[str, Any]] = []
        if obj_pred is not None:
            oscores = obj_pred["scores"].cpu().numpy()
            olabels = obj_pred["labels"].cpu().numpy()
            oboxes = obj_pred["boxes"].cpu().numpy()
            frame_area = max(1.0, float(vid_w * vid_h))
            for idx in range(len(oscores)):
                sc = float(oscores[idx])
                if sc < obj_thr:
                    continue
                cid = int(olabels[idx])
                cat = coco_cats[cid] if 0 <= cid < len(coco_cats) else f"class_{cid}"
                if cat in ("person", "__background__", "N/A", ""):
                    continue
                bx = [float(x) for x in oboxes[idx]]
                bw_px, bh_px = max(1.0, bx[2] - bx[0]), max(1.0, bx[3] - bx[1])
                if (bw_px * bh_px) / frame_area > 0.72 or bh_px < 14.0:
                    continue
                obj_pos = project_floor(0.5 * (bx[0] + bx[2]), bx[3], vid_w, vid_h, cam_pos, v_fov, basis, floor_y=floor_y)
                if obj_pos is None:
                    continue
                dist_cam = float(np.linalg.norm(obj_pos - cam_pos))
                m_per_px = (2.0 * dist_cam * tan_half) / max(1.0, float(vid_h))
                wm = round(max(0.14, min(0.95, bw_px * m_per_px)), 3)
                hm = round(max(0.14, min(1.05, bh_px * m_per_px)), 3)
                dm = round(max(0.14, min(0.85, wm * 0.85)), 3)
                frame_objs.append(
                    {
                        "category": cat,
                        "bbox": bx,
                        "pos": [round(float(x), 3) for x in obj_pos],
                        "size": [wm, hm, dm],
                    }
                )
                obj_det_total += 1

        raw_dets_by_t.append((t_sec, frame_dets))
        raw_objs_by_t.append((t_sec, frame_objs))
        sample_idx += 1

    cap.release()
    del model
    if obj_model is not None:
        del obj_model
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    logger.log("detect", sampled_frames=len(raw_dets_by_t), detections=det_total, object_detections=obj_det_total, dropped_parallel=dropped_parallel)

    # Greedy deterministic multi-person tracking (IoU + floor proximity)
    tracks: list[dict[str, Any]] = []
    for t_sec, dets in raw_dets_by_t:
        used_tracks: set[int] = set()
        for det in dets:
            best_ti = -1
            best_score = 0.0
            fp = np.array(det["floorPos"])
            for ti, tr in enumerate(tracks):
                if ti in used_tracks:
                    continue
                if t_sec - tr["last_t"] > 1.0:
                    continue
                iou_v = _iou(det["bbox"], tr["last_bbox"])
                dist_v = float(np.linalg.norm(fp - np.array(tr["last_pos"])))
                if iou_v > 0.15 or dist_v < 0.8:
                    sc = iou_v + max(0.0, 1.0 - dist_v)
                    if sc > best_score:
                        best_score = sc
                        best_ti = ti
            if best_ti >= 0:
                tr = tracks[best_ti]
                used_tracks.add(best_ti)
                tr["last_t"] = t_sec
                tr["last_bbox"] = det["bbox"]
                tr["last_pos"] = det["floorPos"]
                tr["frames"].append((t_sec, det))
            else:
                tracks.append(
                    {
                        "last_t": t_sec,
                        "last_bbox": det["bbox"],
                        "last_pos": det["floorPos"],
                        "frames": [(t_sec, det)],
                    }
                )

    kept = [tr for tr in tracks if len(tr["frames"]) >= 8]
    if not kept:
        kept = [tr for tr in tracks if len(tr["frames"]) >= 3]
    subjects = []
    for idx, tr in enumerate(kept[:6]):
        letter = chr(ord("a") + idx)
        sid = f"subject_{letter}"
        label = f"Subject {letter.upper()}"
        frs = tr["frames"]
        out_frames = []
        for fi, (t_sec, det) in enumerate(frs):
            # Velocity heading from smoothed neighbors
            j0 = max(0, fi - 2)
            j1 = min(len(frs) - 1, fi + 2)
            p0 = frs[j0][1]["floorPos"]
            p1 = frs[j1][1]["floorPos"]
            dx, dz = p1[0] - p0[0], p1[2] - p0[2]
            if math.hypot(dx, dz) > 0.05:
                hd = round(math.degrees(math.atan2(-dx, -dz)), 1)
            else:
                hd = out_frames[-1]["headingDeg"] if out_frames else 0.0
            # Smooth noisy single-frame KeypointRCNN nose offsets across a 5-frame window
            w0, w1 = max(0, fi - 2), min(len(frs), fi + 3)
            sm_off = sum(float(frs[k][1]["headOffsetDeg"]) for k in range(w0, w1)) / max(1, w1 - w0)
            out_frames.append(
                {
                    "t": t_sec,
                    "floorPos": det["floorPos"],
                    "headingDeg": hd,
                    "headYawDeg": round(hd + sm_off, 1),
                    "headPitchDeg": -5.0,
                    "handsWorld": det["handsWorld"],
                }
            )
        subjects.append({"id": sid, "label": label, "frames": out_frames})

    # Track multi-class recognizable COCO objects without hardcoding categories
    obj_tracks: list[dict[str, Any]] = []
    for t_sec, objs in raw_objs_by_t:
        used_o: set[int] = set()
        for det in objs:
            best_i = -1
            best_sc = 0.0
            dp = np.array(det["pos"])
            for ti, tr in enumerate(obj_tracks):
                if ti in used_o or tr["category"] != det["category"] or t_sec - tr["last_t"] > 1.0:
                    continue
                iou_v = _iou(det["bbox"], tr["last_bbox"])
                dist_v = float(np.linalg.norm(dp - np.array(tr["last_pos"])))
                if iou_v > 0.18 or dist_v < 0.8:
                    sc = iou_v + max(0.0, 1.0 - dist_v)
                    if sc > best_sc:
                        best_sc = sc
                        best_i = ti
            if best_i >= 0:
                tr = obj_tracks[best_i]
                used_o.add(best_i)
                tr["last_t"] = t_sec
                tr["last_bbox"] = det["bbox"]
                tr["last_pos"] = det["pos"]
                tr["frames"].append((t_sec, det))
            else:
                obj_tracks.append(
                    {
                        "category": det["category"],
                        "last_t": t_sec,
                        "last_bbox": det["bbox"],
                        "last_pos": det["pos"],
                        "frames": [(t_sec, det)],
                    }
                )

    subj_pos_by_t: dict[float, list[tuple[str, np.ndarray]]] = {}
    for s in subjects:
        for fr in s["frames"]:
            subj_pos_by_t.setdefault(fr["t"], []).append((s["id"], np.array(fr["floorPos"])))

    STATIC_BG = {"bed", "couch", "dining table", "oven", "refrigerator", "sink", "toilet"}
    kept_objs = []
    for x in obj_tracks:
        if len(x["frames"]) < 4:
            continue
        pts = np.array([fr[1]["pos"] for fr in x["frames"]])
        moved = float(np.linalg.norm(np.ptp(pts, axis=0)))
        if x["category"] in STATIC_BG and moved < 0.25:
            continue
        kept_objs.append((moved, len(x["frames"]), x))
    kept_objs.sort(key=lambda item: (-item[0], -item[1]))

    tracked_objects: list[dict[str, Any]] = []
    for oi, (_, _, tr) in enumerate([it for it in kept_objs[:8]]):
        cat = tr["category"]
        oid = f"obj_{cat.replace(' ', '_')}_{oi + 1}"
        # Use median size across frames so jitter stays smooth
        sz_med = np.median([fr[1]["size"] for fr in tr["frames"]], axis=0)
        sz_list = [round(float(v), 3) for v in sz_med]
        oframes = []
        for t_sec, det in tr["frames"]:
            held_by = None
            best_d = 0.90
            dp = np.array(det["pos"])
            for sid, sp in subj_pos_by_t.get(t_sec, []):
                dd = float(np.linalg.norm(dp - sp))
                if dd < best_d:
                    best_d = dd
                    held_by = sid
            oframes.append({"t": t_sec, "pos": det["pos"], "size": sz_list, "yawDeg": 0.0, "heldBySubjectId": held_by})
        tracked_objects.append({"id": oid, "category": cat, "label": cat.title(), "frames": oframes})

    # Stage 2: RTMW3D metric 3D joints -> smooth Mixamo animation clips (Track A)
    W_s, H_s, D_s = [float(x) for x in shell_doc["shell"]["size"]]
    pose_joints: dict[str, Any] = {}
    if subjects:
        pose_joints = extract_monocam_poses_rtmw3d(cam, video, subjects, floor_y=floor_y)
        for s in subjects:
            sid = s["id"]
            if sid in pose_joints:
                p_times, j_w, sc_w = pose_joints[sid]
                clip = joints_to_mixamo_clip(p_times, j_w, sid, fps=float(fps))
                s["motionClipFile"] = save_motion_clip(scene_dir, sid, clip)
                for fi, fr in enumerate(s["frames"]):
                    if fi < len(j_w):
                        if sc_w[fi, 9] > 0.30:
                            lw = j_w[fi, 9]
                            fr["handsWorld"][0] = [round(max(0.05, min(W_s - 0.05, float(lw[0]))), 3), round(max(0.15, min(H_s - 0.05, float(lw[1]))), 3), round(max(0.05, min(D_s - 0.05, float(lw[2]))), 3)]
                        if sc_w[fi, 10] > 0.30:
                            rw = j_w[fi, 10]
                            fr["handsWorld"][1] = [round(max(0.05, min(W_s - 0.05, float(rw[0]))), 3), round(max(0.15, min(H_s - 0.05, float(rw[1]))), 3), round(max(0.05, min(D_s - 0.05, float(rw[2]))), 3)]
        logger.log("poses_3d", subjects=len(pose_joints))

    # Stage 3: SAM 2.1 Tiny synced foreground mask videos (Track B)
    if subjects:
        upd_cams = generate_person_mask_videos(scene_dir, shell_doc.get("cameras", []), {cam_id: video}, {cam_id: 0.0}, subjects, pose_joints, fps=float(fps))
        shell_doc["cameras"] = upd_cams
        with open(shell_path, "w", encoding="utf-8") as f:
            json.dump(shell_doc, f, indent=2)
        logger.log("masks_sam2", cam_id=cam_id)

    # Stage 4: Open3D scan cluster extraction + 5 Hz Kalman smoothing (Track C)
    if tracked_objects:
        glb_rel = shell_doc.get("generator", {}).get("sceneGlb")
        glb_path = os.path.join(scene_dir, glb_rel) if glb_rel else None
        pts_scan = None
        if not (glb_path and os.path.isfile(glb_path)):
            pb = os.path.join(scene_dir, "points.bin")
            if os.path.isfile(pb):
                arr = np.fromfile(pb, dtype=np.dtype([("xyz", "<f4", 3), ("rgba", "u1", 4)]))
                pts_raw = arr["xyz"].astype(np.float64)
                pt = shell_doc.get("pointsTransform", {})
                Rm = np.asarray(pt.get("rotation3x3", np.eye(3)), dtype=np.float64)
                sc_p = float(pt.get("scale", 1.0))
                tr_p = np.asarray(pt.get("translation", [0.0, 0.0, 0.0]), dtype=np.float64)
                pts_scan = (pts_raw @ Rm.T) * sc_p + tr_p
        tracked_objects = refine_objects_with_clusters(tracked_objects, [cam], glb_path=glb_path, scan_pts=pts_scan, fps_out=5.0)
        logger.log("objects_3d", refined=len(tracked_objects))

    duration_out = round(max([duration] + [f["t"] for s in subjects for f in s["frames"]]), 2)
    scenario_doc = {
        "format": "vault-sightline-shadow scenario v1",
        "units": "metres, seconds, degrees",
        "durationSec": max(1.0, duration_out),
        "hz": fps,
        "scaleRef": shell_doc["pointsTransform"]["scaleRef"],
        "handsOrder": ["left", "right"],
        "note": f"Tracked by ingest_cctv.py from {os.path.basename(video)} ({cam_id}). Unobserved stretches omitted.",
        "occluders": [],
        "subjects": subjects,
        "trackedObjects": tracked_objects,
    }
    scen_path = os.path.join(scene_dir, "scenario.json")
    with open(scen_path, "w", encoding="utf-8") as f:
        json.dump(scenario_doc, f, indent=2)

    # Update manifest if this scene lives inside scenes_dir
    rep_path = os.path.join(scene_dir, "ingest_report.json")
    if os.path.isfile(rep_path):
        rep = json.load(open(rep_path, encoding="utf-8"))
        rep["hasScenario"] = True
        with open(rep_path, "w", encoding="utf-8") as f:
            json.dump(rep, f, indent=2)
        update_scene_manifest(os.path.dirname(os.path.abspath(scene_dir)), rep)

    logger.log("export", subjects=len(subjects), tracked_objects=len(tracked_objects), total_frames=sum(len(s["frames"]) for s in subjects), out=scen_path)
    return {"subjects": len(subjects), "trackedObjects": len(tracked_objects), "frames": sum(len(s["frames"]) for s in subjects), "scenario": scen_path}


def main() -> None:
    ap = argparse.ArgumentParser(description="Track 3D people + recognizable COCO objects from a static CCTV video.")
    ap.add_argument("--video", required=True)
    ap.add_argument("--scene", required=True, help="Scene directory containing room-shell.json")
    ap.add_argument("--cam", default="cam1")
    ap.add_argument("--fps", type=int, default=10)
    ap.add_argument("--score-thr", type=float, default=0.7)
    ap.add_argument("--max-sec", type=float, default=30.0)
    ap.add_argument("--no-objects", action="store_true")
    args = ap.parse_args()
    res = ingest_cctv(
        video=args.video,
        scene_dir=args.scene,
        cam_id=args.cam,
        fps=args.fps,
        score_thr=args.score_thr,
        max_sec=args.max_sec,
        track_objects=not args.no_objects,
    )
    print(json.dumps(res))


if __name__ == "__main__":
    try:
        main()
    except CodedError as exc:
        print(json.dumps({"error": exc.code, "message": exc.message}), file=sys.stderr)
        sys.exit(2)
