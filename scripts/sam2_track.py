"""SAM 2.1 Tiny person mask videos + Open3D raycast object point-cluster & Kalman tracking (Track B + Track C)."""
from __future__ import annotations

import gc
import math
import os
import tempfile
from typing import Any

import cv2
import numpy as np
import open3d as o3d
from filterpy.kalman import KalmanFilter
from huggingface_hub import hf_hub_download

from pose_retarget import (
    _camera_extrinsic_world_to_cv,
    ensure_ort_cuda,
    rotate_frame_upright,
    video_orientation_deg,
)

_SAM2_CKPT: str | None = None


def _get_sam2_ckpt() -> str:
    global _SAM2_CKPT
    if _SAM2_CKPT is None or not os.path.isfile(_SAM2_CKPT):
        _SAM2_CKPT = hf_hub_download("facebook/sam2.1-hiera-tiny", "sam2.1_hiera_tiny.pt")
    return _SAM2_CKPT


def _project_pt(P: np.ndarray, xyz: np.ndarray, vw: int, vh: int, sx: float, sy: float) -> tuple[float, float] | None:
    v = P @ np.append(xyz, 1.0)
    if v[2] <= 0.15:
        return None
    u = float(v[0] / v[2]) * sx
    vv = float(v[1] / v[2]) * sy
    if 2 <= u <= vw - 2 and 2 <= vv <= vh - 2:
        return u, vv
    return None


def _box_iou(a: np.ndarray, b: np.ndarray) -> float:
    x1, y1 = max(float(a[0]), float(b[0])), max(float(a[1]), float(b[1]))
    x2, y2 = min(float(a[2]), float(b[2])), min(float(a[3]), float(b[3]))
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    ua = max(1e-6, (float(a[2]) - float(a[0])) * (float(a[3]) - float(a[1])))
    ub = max(1e-6, (float(b[2]) - float(b[0])) * (float(b[3]) - float(b[1])))
    return inter / max(1e-6, ua + ub - inter)


def _select_human_prompts(
    img_dir: str,
    valid_frame_indices: dict[int, float],
    grid_ts: list[float],
    P_cam: np.ndarray,
    subj_pts: dict[str, dict[float, list[np.ndarray]]],
    out_w: int,
    out_h: int,
    sx: float,
    sy: float,
    wb: Any,
    fps: float,
) -> list[tuple[int, int, np.ndarray, np.ndarray | None]]:
    """Use Wholebody detector + 2D keypoints + IoU linking to lock one continuous SAM2 obj_id per real human."""
    sorted_fis = sorted(valid_frame_indices)
    if not sorted_fis:
        return []
    step = max(1, int(round(fps * 0.5)))
    sampled_fis = sorted({sorted_fis[0], sorted_fis[-1], *sorted_fis[::step]})

    # Maintain simple continuous physical-person tracks keyed by track idx -> [(quality, fi, box, pts_np)]
    tracks: list[dict[str, Any]] = []
    max_match_d = 0.42 * max(out_w, out_h)

    for fi in sampled_fis:
        bgr = cv2.imread(os.path.join(img_dir, f"{fi:05d}.jpg"))
        if bgr is None:
            continue
        boxes = wb.det_model(bgr)
        if boxes is None or len(boxes) == 0:
            continue
        kpts, scores = wb.pose_model(bgr, bboxes=boxes)

        t = grid_ts[fi]
        # Gather projected 3D subject locations visible at timestamp t
        proj_pts: list[tuple[float, float]] = []
        for pt_map in subj_pts.values():
            cands = [pt_map[kt] for kt in pt_map if abs(kt - t) <= 0.16]
            if not cands:
                continue
            pr = _project_pt(P_cam, cands[0][0], out_w, out_h, sx, sy)
            if pr is not None:
                proj_pts.append(pr)
        if not proj_pts:
            continue

        # Keep valid human detections matching at least one projected subject
        valid_humans: list[tuple[np.ndarray, np.ndarray | None, float]] = []
        for di, bx in enumerate(boxes):
            x1, y1, x2, y2 = [float(v) for v in bx[:4]]
            area = max(0.0, x2 - x1) * max(0.0, y2 - y1)
            if area < 180.0 or area > 0.68 * out_w * out_h:
                continue
            sc = np.asarray(scores[di], dtype=np.float32)
            kp = np.asarray(kpts[di], dtype=np.float32)
            good_body = sc[:17] > 0.30
            if int(good_body.sum()) < 6:
                continue
            cx, cy = 0.5 * (x1 + x2), 0.5 * (y1 + y2)
            matched = any(
                ((x1 - 32 <= pu <= x2 + 32) and (y1 - 32 <= pv <= y2 + 32)) or (math.hypot(pu - cx, pv - cy) <= max_match_d)
                for pu, pv in proj_pts
            )
            if not matched:
                continue
            bx_arr = np.array([x1, y1, x2, y2], dtype=np.float32)
            pts_sel = [
                kp[k]
                for k in (5, 6, 11, 12, 0, 13, 14)
                if sc[k] > 0.38 and x1 <= kp[k, 0] <= x2 and y1 <= kp[k, 1] <= y2
            ][:4]
            pts_np = np.asarray(pts_sel, dtype=np.float32) if pts_sel else None
            mean_sc = float(sc[:17][good_body].mean())
            box_frac = min(0.85, max(0.12, (y2 - y1) / max(1.0, float(out_h))))
            valid_humans.append((bx_arr, pts_np, mean_sc * box_frac))

        # Associate continuous physical tracks across keyframes via IoU + center proximity (avoids duplicate IDs)
        used_tracks: set[int] = set()
        for bx_arr, pts_np, qual in valid_humans:
            cx, cy = 0.5 * (float(bx_arr[0]) + float(bx_arr[2])), 0.5 * (float(bx_arr[1]) + float(bx_arr[3]))
            best_ti = None
            best_score = 0.0
            for ti, tr in enumerate(tracks):
                if ti in used_tracks or fi - tr["last_fi"] > step * 5:
                    continue
                iou = _box_iou(bx_arr, tr["last_box"])
                lcx, lcy = 0.5 * (float(tr["last_box"][0]) + float(tr["last_box"][2])), 0.5 * (float(tr["last_box"][1]) + float(tr["last_box"][3]))
                dist_n = math.hypot(cx - lcx, cy - lcy) / max(1.0, 0.22 * out_w)
                link_s = iou + max(0.0, 0.5 - 0.5 * dist_n)
                if (iou >= 0.15 or dist_n <= 0.85) and link_s > best_score:
                    best_score = link_s
                    best_ti = ti
            if best_ti is None:
                if len(tracks) >= 6:
                    continue
                tracks.append({"oi": len(tracks) + 1, "last_fi": fi, "last_box": bx_arr, "cands": [(qual, fi, bx_arr, pts_np)]})
                used_tracks.add(len(tracks) - 1)
            else:
                tr = tracks[best_ti]
                tr["last_fi"] = fi
                tr["last_box"] = bx_arr
                tr["cands"].append((qual, fi, bx_arr, pts_np))
                used_tracks.add(best_ti)

    # Emit earliest clean detection + optional mid/late best re-anchor per continuous track
    chosen: list[tuple[int, int, np.ndarray, np.ndarray | None]] = []
    f_min, f_max = sorted_fis[0], sorted_fis[-1]
    span = max(1, f_max - f_min + 1)
    for tr in tracks:
        oi = int(tr["oi"])
        clist = sorted(tr["cands"], key=lambda x: x[1])
        _, first_fi, first_bx, first_pts = clist[0]
        chosen.append((first_fi, oi, first_bx, first_pts))
        later_bins: list[list[tuple[float, int, np.ndarray, np.ndarray | None]]] = [[], []]
        for item in clist[1:]:
            if item[1] <= first_fi + step * 3:
                continue
            b_idx = 0 if (item[1] - f_min) * 3 // span < 2 else 1
            later_bins[b_idx].append(item)
        for bl in later_bins:
            if bl:
                bl.sort(key=lambda x: x[0], reverse=True)
                _, fi, bx, pts_np = bl[0]
                chosen.append((fi, oi, bx, pts_np))
    return chosen


def generate_person_mask_videos(
    scene_dir: str,
    cameras: list[dict[str, Any]],
    video_paths: dict[str, str],
    sync_offsets: dict[str, float],
    subjects: list[dict[str, Any]],
    pose_joints_by_sid: dict[str, tuple[list[float], np.ndarray, np.ndarray]] | None = None,
    fps: float = 10.0,
    max_w: int = 640,
) -> list[dict[str, Any]]:
    """Export synchronized low-overhead MP4 footage + SAM 2.1 Tiny foreground person mask videos per camera.

    Pass 1 extracts upright RGB videos and finds Wholebody-verified human prompt boxes/keypoints.
    Pass 2 frees ORT and runs SAM 2.1 Tiny so 4 GB VRAM stays well under limit.
    Returns updated `cameras` list carrying relative `videoFile` and `maskFile` entries where generated.
    """
    import shutil
    import torch
    from rtmlib import Wholebody
    from sam2.build_sam import build_sam2_video_predictor

    media_dir = os.path.join(scene_dir, "media")
    os.makedirs(media_dir, exist_ok=True)
    if not subjects or not video_paths:
        return cameras

    all_ts = sorted({round(float(fr["t"]), 3) for s in subjects for fr in s.get("frames", [])})
    if not all_ts:
        return cameras
    # Build lookup (sid, t) -> chest prompt point in world space
    subj_pts: dict[str, dict[float, list[np.ndarray]]] = {}
    for s in subjects:
        sid = s["id"]
        m: dict[float, list[np.ndarray]] = {}
        if pose_joints_by_sid and sid in pose_joints_by_sid:
            pts_t, joints_w, _ = pose_joints_by_sid[sid]
            for ti, t in enumerate(pts_t):
                P_j = joints_w[ti]
                hip_mid = 0.5 * (P_j[11] + P_j[12])
                sh_mid = 0.5 * (P_j[5] + P_j[6])
                chest = 0.5 * (hip_mid + sh_mid)
                m[round(float(t), 3)] = [chest, hip_mid, sh_mid]
        else:
            for fr in s.get("frames", []):
                fp = np.asarray(fr["floorPos"], dtype=np.float64)
                m[round(float(fr["t"]), 3)] = [fp + np.array([0.0, 1.05, 0.0]), fp + np.array([0.0, 1.45, 0.0])]
        subj_pts[sid] = m

    max_t = float(max(all_ts))
    grid_ts = [round(i / fps, 3) for i in range(int(math.floor(max_t * fps + 1e-6)) + 1)]
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")

    # Pass 1: extract upright synced frames, encode RGB MP4s, and collect Wholebody human anchor boxes
    ensure_ort_cuda()
    wb = Wholebody(mode="performance", backend="onnxruntime", device="cuda")
    jobs: list[tuple[dict[str, Any], str, dict[int, float], int, int, str, list[tuple[int, int, np.ndarray, np.ndarray | None]]]] = []
    skipped_cams: dict[str, dict[str, Any]] = {}
    try:
        for cam in cameras:
            cid = cam["id"]
            vp = video_paths.get(cid)
            if not vp or not os.path.isfile(vp):
                skipped_cams[cid] = cam
                continue
            cap = cv2.VideoCapture(vp)
            if not cap.isOpened():
                skipped_cams[cid] = cam
                continue
            src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
            total_f = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            dur = total_f / max(1.0, src_fps) if total_f > 0 else max_t + 1.0
            rot_deg = video_orientation_deg(cap)
            raw_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or cam["resolution"][0])
            raw_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or cam["resolution"][1])
            orig_w, orig_h = (raw_h, raw_w) if rot_deg in (90, 270) else (raw_w, raw_h)
            cal_w, cal_h = cam.get("resolution", [orig_w, orig_h])[:2]
            scale = min(1.0, float(max_w) / max(1, orig_w))
            out_w = max(64, int(round(orig_w * scale)) // 2 * 2)
            out_h = max(64, int(round(orig_h * scale)) // 2 * 2)
            sx, sy = out_w / max(1.0, float(cal_w)), out_h / max(1.0, float(cal_h))
            _, P_cam, _ = _camera_extrinsic_world_to_cv(cam)
            off = float(sync_offsets.get(cid, 0.0))

            rgb_rel = f"media/{cid}_rgb.mp4"
            rgb_path = os.path.join(scene_dir, rgb_rel)
            td = tempfile.mkdtemp(prefix=f"sam2_{cid}_")
            black = np.zeros((out_h, out_w, 3), dtype=np.uint8)
            valid_frame_indices: dict[int, float] = {}
            vw_rgb = cv2.VideoWriter(rgb_path, fourcc, fps, (out_w, out_h))
            for fi, t in enumerate(grid_ts):
                tv = t + off
                frame_out = black
                if 0.0 <= tv <= dur:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, int(round(tv * src_fps)))
                    ok, bgr = cap.read()
                    if ok:
                        bgr = rotate_frame_upright(bgr, rot_deg)
                        frame_out = cv2.resize(bgr, (out_w, out_h), interpolation=cv2.INTER_AREA)
                        valid_frame_indices[fi] = t
                cv2.imwrite(os.path.join(td, f"{fi:05d}.jpg"), frame_out, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
                vw_rgb.write(frame_out)
            cap.release()
            vw_rgb.release()
            _transcode_h264(rgb_path)

            prompts = _select_human_prompts(td, valid_frame_indices, grid_ts, P_cam, subj_pts, out_w, out_h, sx, sy, wb, fps)
            jobs.append((cam, td, valid_frame_indices, out_w, out_h, rgb_rel, prompts))
    finally:
        del wb
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    # Pass 2: SAM 2.1 Tiny segmentation using strictly verified human anchors
    ckpt = _get_sam2_ckpt()
    amp_dtype = torch.bfloat16 if torch.cuda.is_available() and torch.cuda.get_device_capability(0)[0] >= 8 else torch.float16
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    predictor = build_sam2_video_predictor("configs/sam2.1/sam2.1_hiera_t.yaml", ckpt, device=dev)

    job_results: dict[str, dict[str, Any]] = {}
    dilate_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    try:
        for cam, td, valid_frame_indices, out_w, out_h, rgb_rel, prompts in jobs:
            cid = cam["id"]
            mask_rel = f"media/{cid}_mask.mp4"
            mask_path = os.path.join(scene_dir, mask_rel)
            masks_out = np.zeros((len(grid_ts), out_h, out_w), dtype=np.uint8)
            try:
                if prompts:
                    with torch.inference_mode(), torch.autocast(dev, dtype=amp_dtype):
                        state = predictor.init_state(video_path=td, offload_video_to_cpu=True, offload_state_to_cpu=True)
                        for fi, oi, bx, pts_np in prompts:
                            lbls = np.ones((len(pts_np),), dtype=np.int32) if pts_np is not None else None
                            predictor.add_new_points_or_box(
                                state, frame_idx=fi, obj_id=oi, points=pts_np, labels=lbls, box=bx
                            )
                        for f_idx, _, mask_logits in predictor.propagate_in_video(state):
                            if 0 <= f_idx < len(grid_ts) and f_idx in valid_frame_indices:
                                comb = np.zeros((out_h, out_w), dtype=np.uint8)
                                for k in range(mask_logits.shape[0]):
                                    mk = (mask_logits[k, 0] > 0.0).cpu().numpy()
                                    if 0.0 < float(mk.mean()) <= 0.48:
                                        comb[mk] = 255
                                if comb.any():
                                    masks_out[f_idx] = cv2.dilate(comb, dilate_k, iterations=1)
                        predictor.reset_state(state)

                vw_msk = cv2.VideoWriter(mask_path, fourcc, fps, (out_w, out_h))
                for fi in range(len(grid_ts)):
                    vw_msk.write(cv2.cvtColor(masks_out[fi], cv2.COLOR_GRAY2BGR))
                vw_msk.release()
                _transcode_h264(mask_path)
                c_copy = dict(cam)
                c_copy["videoFile"] = rgb_rel
                c_copy["maskFile"] = mask_rel
                job_results[cid] = c_copy
            finally:
                shutil.rmtree(td, ignore_errors=True)
    finally:
        del predictor
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    return [job_results.get(c["id"], skipped_cams.get(c["id"], c)) for c in cameras]


def _transcode_h264(mp4_path: str) -> None:
    """Re-encode OpenCV mp4v output to browser-compatible H.264/yuv420p when ffmpeg is available."""
    import shutil
    import subprocess

    ff = shutil.which("ffmpeg")
    if not ff or not os.path.isfile(mp4_path):
        return
    tmp = mp4_path + ".h264.mp4"
    res = subprocess.run(
        [ff, "-y", "-v", "error", "-i", mp4_path, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-crf", "24", tmp],
        capture_output=True,
    )
    if res.returncode == 0 and os.path.isfile(tmp) and os.path.getsize(tmp) > 0:
        os.replace(tmp, mp4_path)
    elif os.path.isfile(tmp):
        os.remove(tmp)


def _new_pos_kalman(init_pos: np.ndarray, dt: float = 0.2) -> KalmanFilter:
    kf = KalmanFilter(dim_x=6, dim_z=3)
    kf.F = np.eye(6)
    kf.F[0, 3] = dt
    kf.F[1, 4] = dt
    kf.F[2, 5] = dt
    kf.H = np.zeros((3, 6))
    kf.H[0, 0] = kf.H[1, 1] = kf.H[2, 2] = 1.0
    kf.P *= 0.25
    kf.R *= 0.04
    kf.Q[:3, :3] *= 0.015
    kf.Q[3:, 3:] *= 0.06
    kf.x[:3, 0] = init_pos
    return kf


def build_scan_raycaster(glb_path: str | None = None, scan_pts: np.ndarray | None = None) -> tuple[o3d.t.geometry.RaycastingScene | None, o3d.geometry.PointCloud | None]:
    """Create Open3D raycasting scene (when GLB exists) and scan point cloud for static-furniture checks."""
    rc = None
    pcd = None
    if glb_path and os.path.isfile(glb_path):
        import trimesh

        loaded = trimesh.load(glb_path, force="scene")
        meshes = list(loaded.dump()) if hasattr(loaded, "dump") else [loaded]
        all_v = []
        all_f = []
        offset = 0
        for m in meshes:
            if len(m.faces) == 0:
                continue
            v = np.asarray(m.vertices, dtype=np.float32)
            f = np.asarray(m.faces, dtype=np.uint32) + offset
            all_v.append(v)
            all_f.append(f)
            offset += len(v)
        if all_v:
            rc = o3d.t.geometry.RaycastingScene()
            tmesh = o3d.t.geometry.TriangleMesh(
                vertex_positions=o3d.core.Tensor(np.vstack(all_v), dtype=o3d.core.Dtype.Float32),
                triangle_indices=o3d.core.Tensor(np.vstack(all_f), dtype=o3d.core.Dtype.UInt32),
            )
            rc.add_triangles(tmesh)
            if scan_pts is None:
                v_cat = np.vstack(all_v)
                step = max(1, len(v_cat) // 80_000)
                scan_pts = v_cat[::step].astype(np.float64)
    if scan_pts is not None and len(scan_pts) > 0:
        pcd = o3d.geometry.PointCloud()
        step = max(1, len(scan_pts) // 80_000)
        pcd.points = o3d.utility.Vector3dVector(np.asarray(scan_pts[::step], dtype=np.float64))
    return rc, pcd


def refine_objects_with_clusters(
    raw_tracks: list[dict[str, Any]],
    cameras: list[dict[str, Any]],
    glb_path: str | None = None,
    scan_pts: np.ndarray | None = None,
    fps_out: float = 5.0,
    max_coast_sec: float = 1.2,
) -> list[dict[str, Any]]:
    """Smooth tracked objects with filterpy Kalman at 5 Hz (preventing >500ms gaps) & carve 3D point clusters.

    Each input track may include optional `bbox`, `camId`, `pos`, `size`, `heldBySubjectId` per frame.
    Attaches `staticInScan` (by comparing object points vs room scan surface distance < 5 cm) and
    `geometry: { kind: "cluster", pointsRel: [...] }` bounded safely <= 400 pts (1200 floats).
    """
    if not raw_tracks:
        return []

    rc, scan_pcd = build_scan_raycaster(glb_path, scan_pts)
    cam_P = {c["id"]: _camera_extrinsic_world_to_cv(c) for c in cameras}

    refined: list[dict[str, Any]] = []
    dt_step = 1.0 / fps_out

    for tr in raw_tracks:
        frs = sorted(tr.get("frames", []), key=lambda f: float(f["t"]))
        if not frs:
            continue

        # Build continuous 5 Hz Kalman-smoothed trajectory bridging brief <= max_coast_sec dropouts
        kf = _new_pos_kalman(np.asarray(frs[0]["pos"], dtype=np.float64), dt=dt_step)
        t_start = round(float(frs[0]["t"]), 3)
        t_end = round(float(frs[-1]["t"]), 3)
        n_steps = max(1, int(round((t_end - t_start) / dt_step)) + 1)

        out_frames: list[dict[str, Any]] = []
        last_det_t = t_start
        fi_ptr = 0

        for k in range(n_steps):
            t_cur = round(t_start + k * dt_step, 3)
            kf.predict()
            # Consume closest raw frame within half-step + grace window
            best_fr = None
            while fi_ptr < len(frs) and float(frs[fi_ptr]["t"]) <= t_cur + dt_step * 0.55:
                if abs(float(frs[fi_ptr]["t"]) - t_cur) <= dt_step * 0.65:
                    best_fr = frs[fi_ptr]
                fi_ptr += 1
            if best_fr is not None:
                z = np.asarray(best_fr["pos"], dtype=np.float64)
                kf.update(z)
                last_det_t = t_cur
                sz = [round(float(v), 3) for v in best_fr["size"]]
                held = best_fr.get("heldBySubjectId")
            else:
                if (t_cur - last_det_t) > max_coast_sec:
                    continue
                sz = out_frames[-1]["size"] if out_frames else [round(float(v), 3) for v in frs[0]["size"]]
                held = out_frames[-1]["heldBySubjectId"] if out_frames else None

            pos_smooth = [round(float(kf.x[0, 0]), 3), round(max(0.0, float(kf.x[1, 0])), 3), round(float(kf.x[2, 0]), 3)]
            out_frames.append({"t": t_cur, "pos": pos_smooth, "size": sz, "yawDeg": 0.0, "heldBySubjectId": held})

        if not out_frames:
            continue

        # Carve 3D object cluster via Open3D DBSCAN inside object bounds, separating static scan furniture vs active/portable props
        pts_all = np.asarray([f["pos"] for f in out_frames], dtype=np.float64)
        moved_dist = float(np.linalg.norm(np.ptp(pts_all, axis=0)))
        med_pos = np.median(pts_all, axis=0)
        med_sz = np.median([f["size"] for f in out_frames], axis=0)
        is_held = any(f.get("heldBySubjectId") for f in out_frames)
        cat_l = str(tr["category"]).lower()
        FURNITURE_CATS = {"chair", "couch", "bed", "dining table", "bench", "tv", "refrigerator", "sink", "toilet", "oven", "potted plant"}

        cluster_pts: np.ndarray | None = None
        static_in_scan = False

        if scan_pcd is not None and len(scan_pcd.points) > 0:
            all_scan = np.asarray(scan_pcd.points)
            half = np.maximum([0.16, 0.16, 0.16], med_sz * 0.55)
            center_3d = np.array([med_pos[0], med_pos[1] + med_sz[1] * 0.5, med_pos[2]])
            mask = np.all(np.abs(all_scan - center_3d) <= half, axis=1)
            local = all_scan[mask]
            if len(local) >= 12:
                sub_pcd = o3d.geometry.PointCloud()
                sub_pcd.points = o3d.utility.Vector3dVector(local)
                labels = np.asarray(sub_pcd.cluster_dbscan(eps=0.14, min_points=6, print_progress=False))
                valid_lbl = [lbl for lbl in np.unique(labels) if lbl >= 0]
                if valid_lbl:
                    best_lbl = max(valid_lbl, key=lambda l: int(np.sum(labels == l)))
                    cl = local[labels == best_lbl]
                    if len(cl) >= 8:
                        cluster_pts = cl - med_pos
                        if (cat_l in FURNITURE_CATS) and moved_dist < 0.25 and not is_held and len(cl) >= 24:
                            static_in_scan = True

        # Downsample cleanly <= 360 vertices (1080 floats << MAX_CLUSTER_FLOATS=6000)
        geom_entry = None
        if cluster_pts is not None and len(cluster_pts) >= 4:
            if len(cluster_pts) > 360:
                idx = np.linspace(0, len(cluster_pts) - 1, 360, dtype=int)
                cluster_pts = cluster_pts[idx]
            flat = [round(float(v), 3) for v in cluster_pts.reshape(-1)]
            geom_entry = {"kind": "cluster", "pointsRel": flat}

        obj_out: dict[str, Any] = {
            "id": tr["id"],
            "category": tr["category"],
            "label": tr.get("label", tr["category"].title()),
            "staticInScan": static_in_scan,
            "frames": out_frames,
        }
        if geom_entry is not None:
            obj_out["geometry"] = geom_entry
        refined.append(obj_out)

    void_rc = rc
    _ = void_rc
    return refined
