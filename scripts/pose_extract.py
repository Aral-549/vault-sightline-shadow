"""High-level 3D human joint extractors (multi-cam RTMW, single-cam RTMW3D, SMPL FK) -> COCO-Wholebody [T, 133, 3]."""
from __future__ import annotations

import gc
import math
from typing import Any

import cv2
import numpy as np

from pose_retarget import (
    _camera_extrinsic_world_to_cv,
    ensure_ort_cuda,
    lift_rtmw3d_to_world,
    rotate_frame_upright,
    smooth_and_floor_joints,
    triangulate_point_multicam,
    video_orientation_deg,
)


def _project_world_to_px(P: np.ndarray, xyz: np.ndarray) -> tuple[float, float] | None:
    v = P @ np.append(xyz, 1.0)
    if v[2] <= 0.15:
        return None
    return float(v[0] / v[2]), float(v[1] / v[2])


def _match_person_det(
    P: np.ndarray,
    expected_pos: np.ndarray,
    kpts: np.ndarray,
    scores: np.ndarray,
    vw: int,
    vh: int,
) -> int | None:
    """Match detected person index to tracked world position via hip/torso reprojection."""
    if len(kpts) == 0:
        return None
    uv = _project_world_to_px(P, expected_pos + np.array([0.0, 0.95, 0.0]))
    if uv is None or not (-120 <= uv[0] <= vw + 120 and -120 <= uv[1] <= vh + 120):
        return None
    best_idx = None
    best_d = 260.0
    for idx in range(len(kpts)):
        # Body hips+shoulders center in 2D pixels
        pts = [kpts[idx, k] for k in (5, 6, 11, 12) if scores[idx, k] > 0.2]
        if not pts:
            pts = [kpts[idx, k] for k in range(17) if scores[idx, k] > 0.2]
        if not pts:
            continue
        c = np.mean(pts, axis=0)
        d = math.hypot(float(c[0]) - uv[0], float(c[1]) - uv[1])
        if d < best_d:
            best_d = d
            best_idx = idx
    return best_idx


def extract_multicam_poses_rtmw(
    cameras: list[dict[str, Any]],
    video_paths: dict[str, str],
    sync_offsets: dict[str, float],
    subject_tracks: list[dict[str, Any]],
    floor_y: float = 0.0,
) -> dict[str, tuple[list[float], np.ndarray, np.ndarray]]:
    """Extract triangulated `[T, 133, 3]` 3D poses + scores per subject across calibrated cameras."""
    ensure_ort_cuda()
    from rtmlib import Wholebody, Wholebody3d

    cam_by_id = {c["id"]: c for c in cameras}
    cam_P = {c["id"]: _camera_extrinsic_world_to_cv(c) for c in cameras}

    # Build timestamp union needed across all subjects
    all_ts = sorted({round(float(fr["t"]), 3) for s in subject_tracks for fr in s["frames"]})
    if not all_ts:
        return {}

    wb = Wholebody(mode="performance", backend="onnxruntime", device="cuda")
    # Run 2D Wholebody detection per camera across timeline timestamps
    dets_by_cam_t: dict[str, dict[float, tuple[np.ndarray, np.ndarray, tuple[int, int]]]] = {}
    for cid, vp in video_paths.items():
        if cid not in cam_by_id:
            continue
        cap = cv2.VideoCapture(vp)
        if not cap.isOpened():
            continue
        src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        total_f = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        dur = total_f / max(1.0, src_fps) if total_f > 0 else 60.0
        rot_deg = video_orientation_deg(cap)
        raw_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or cam_by_id[cid]["resolution"][0])
        raw_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or cam_by_id[cid]["resolution"][1])
        vw, vh = (raw_h, raw_w) if rot_deg in (90, 270) else (raw_w, raw_h)
        off = float(sync_offsets.get(cid, 0.0))
        cam_map: dict[float, tuple[np.ndarray, np.ndarray, tuple[int, int]]] = {}
        for t in all_ts:
            tv = t + off
            if tv < 0.0 or tv > dur:
                continue
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(round(tv * src_fps)))
            ok, bgr = cap.read()
            if not ok:
                continue
            bgr = rotate_frame_upright(bgr, rot_deg)
            kp, sc = wb(bgr)
            cam_map[t] = (np.asarray(kp, dtype=np.float64), np.asarray(sc, dtype=np.float64), (vw, vh))
        cap.release()
        dets_by_cam_t[cid] = cam_map

    del wb
    gc.collect()

    # Optional single-view fallback helper loaded only if any frame lacks 2 views
    wb3: Wholebody3d | None = None
    mono_cache: dict[tuple[str, float], tuple[np.ndarray, np.ndarray, np.ndarray] | None] = {}

    def _get_wb3() -> Wholebody3d:
        nonlocal wb3
        if wb3 is None:
            wb3 = Wholebody3d(backend="onnxruntime", device="cuda")
        return wb3

    def _mono_fallback(cid: str, t: float, expected_pos: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
        key = (cid, t)
        if key not in mono_cache:
            vp = video_paths.get(cid)
            if not vp:
                mono_cache[key] = None
            else:
                cap = cv2.VideoCapture(vp)
                rot_mono = video_orientation_deg(cap)
                src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
                tv = t + float(sync_offsets.get(cid, 0.0))
                cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, int(round(tv * src_fps))))
                ok, bgr = cap.read()
                cap.release()
                if ok:
                    bgr = rotate_frame_upright(bgr, rot_mono)
                    k3, sc3, _, k2 = _get_wb3()(bgr)
                    mono_cache[key] = (k3, sc3, k2)
                else:
                    mono_cache[key] = None
        res = mono_cache[key]
        if res is None:
            return None
        k3, sc3, k2 = res
        _, P, _ = cam_P[cid]
        vw, vh = cam_by_id[cid]["resolution"]
        idx = _match_person_det(P, expected_pos, k2, sc3, int(vw), int(vh))
        if idx is None:
            return None
        pts_w = lift_rtmw3d_to_world(cam_by_id[cid], k3[idx], k2[idx], sc3[idx], floor_y=floor_y)
        return (pts_w, sc3[idx]) if pts_w is not None else None

    out: dict[str, tuple[list[float], np.ndarray, np.ndarray]] = {}
    for subj in subject_tracks:
        sid = subj["id"]
        frs = subj["frames"]
        times = [round(float(fr["t"]), 3) for fr in frs]
        T = len(times)
        joints_w = np.zeros((T, 133, 3), dtype=np.float64)
        scores_w = np.zeros((T, 133), dtype=np.float64)

        for fi, fr in enumerate(frs):
            t = times[fi]
            exp_pos = np.asarray(fr["floorPos"], dtype=np.float64)
            # Default fallback standing skeleton around tracked floorPos
            joints_w[fi] = _standing_fallback(exp_pos, float(fr.get("headingDeg", 0.0)), floor_y)

            matched_views: list[tuple[str, np.ndarray, np.ndarray, np.ndarray]] = []
            for cid, cam_map in dets_by_cam_t.items():
                if t not in cam_map:
                    continue
                kpts, scores, (vw, vh) = cam_map[t]
                _, P, _ = cam_P[cid]
                idx = _match_person_det(P, exp_pos, kpts, scores, vw, vh)
                if idx is not None:
                    matched_views.append((cid, P, kpts[idx], scores[idx]))

            if len(matched_views) >= 2:
                for j in range(133):
                    obs = [
                        (P, float(kp[j, 0]), float(kp[j, 1]), float(sc[j]))
                        for _, P, kp, sc in matched_views
                        if sc[j] >= 0.30
                    ]
                    tri = triangulate_point_multicam(obs)
                    if tri is not None and -1.0 < tri[1] < 4.5:
                        joints_w[fi, j] = tri
                        scores_w[fi, j] = float(max(o[3] for o in obs))
            elif len(matched_views) == 1:
                cid = matched_views[0][0]
                mono = _mono_fallback(cid, t, exp_pos)
                if mono is not None:
                    pts_w, sc3 = mono
                    # Keep hips anchored near known floorPos XZ if mono drift exceeds 0.85m
                    hip_w = 0.5 * (pts_w[11] + pts_w[12])
                    if np.linalg.norm(hip_w[[0, 2]] - exp_pos[[0, 2]]) > 0.85:
                        pts_w[:, 0] += exp_pos[0] - hip_w[0]
                        pts_w[:, 2] += exp_pos[2] - hip_w[2]
                    joints_w[fi] = pts_w
                    scores_w[fi] = sc3

        joints_w = smooth_and_floor_joints(times, joints_w, scores_w, floor_y=floor_y)
        out[sid] = (times, joints_w, scores_w)

    if wb3 is not None:
        del wb3
        gc.collect()
    return out


def extract_monocam_poses_rtmw3d(
    cam: dict[str, Any],
    video_path: str,
    subject_tracks: list[dict[str, Any]],
    floor_y: float = 0.0,
) -> dict[str, tuple[list[float], np.ndarray, np.ndarray]]:
    """Extract metric `[T, 133, 3]` poses per subject from a single calibrated CCTV video via RTMW3D."""
    ensure_ort_cuda()
    from rtmlib import Wholebody3d

    _, P, _ = _camera_extrinsic_world_to_cv(cam)
    all_ts = sorted({round(float(fr["t"]), 3) for s in subject_tracks for fr in s["frames"]})
    if not all_ts:
        return {}

    wb3 = Wholebody3d(backend="onnxruntime", device="cuda")
    cap = cv2.VideoCapture(video_path)
    rot_deg = video_orientation_deg(cap)
    src_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    raw_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or cam["resolution"][0])
    raw_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or cam["resolution"][1])
    vw, vh = (raw_h, raw_w) if rot_deg in (90, 270) else (raw_w, raw_h)
    dets_by_t: dict[float, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}
    for t in all_ts:
        cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, int(round(t * src_fps))))
        ok, bgr = cap.read()
        if not ok:
            continue
        bgr = rotate_frame_upright(bgr, rot_deg)
        k3, sc3, _, k2 = wb3(bgr)
        dets_by_t[t] = (np.asarray(k3, dtype=np.float64), np.asarray(sc3, dtype=np.float64), np.asarray(k2, dtype=np.float64))
    cap.release()
    del wb3
    gc.collect()

    out: dict[str, tuple[list[float], np.ndarray, np.ndarray]] = {}
    for subj in subject_tracks:
        sid = subj["id"]
        frs = subj["frames"]
        times = [round(float(fr["t"]), 3) for fr in frs]
        T = len(times)
        joints_w = np.zeros((T, 133, 3), dtype=np.float64)
        scores_w = np.zeros((T, 133), dtype=np.float64)
        for fi, fr in enumerate(frs):
            t = times[fi]
            exp_pos = np.asarray(fr["floorPos"], dtype=np.float64)
            joints_w[fi] = _standing_fallback(exp_pos, float(fr.get("headingDeg", 0.0)), floor_y)
            if t not in dets_by_t:
                continue
            k3, sc3, k2 = dets_by_t[t]
            idx = _match_person_det(P, exp_pos, k2, sc3, vw, vh)
            if idx is None:
                continue
            pts_w = lift_rtmw3d_to_world(cam, k3[idx], k2[idx], sc3[idx], floor_y=floor_y)
            if pts_w is not None:
                hip_w = 0.5 * (pts_w[11] + pts_w[12])
                if np.linalg.norm(hip_w[[0, 2]] - exp_pos[[0, 2]]) > 1.0:
                    pts_w[:, 0] += exp_pos[0] - hip_w[0]
                    pts_w[:, 2] += exp_pos[2] - hip_w[2]
                joints_w[fi] = pts_w
                scores_w[fi] = sc3[idx]
        joints_w = smooth_and_floor_joints(times, joints_w, scores_w, floor_y=floor_y)
        out[sid] = (times, joints_w, scores_w)
    return out


def _standing_fallback(pos: np.ndarray, heading_deg: float, floor_y: float = 0.0) -> np.ndarray:
    rad = math.radians(heading_deg)
    fwd = np.array([-math.sin(rad), 0.0, -math.cos(rad)], dtype=np.float64)
    left = np.array([-math.cos(rad), 0.0, math.sin(rad)], dtype=np.float64)
    up = np.array([0.0, 1.0, 0.0], dtype=np.float64)
    base = np.array([pos[0], floor_y, pos[2]], dtype=np.float64)
    pts = np.zeros((133, 3), dtype=np.float64)
    pts[0] = base + 1.66 * up + 0.12 * fwd
    pts[3], pts[4] = base + 1.66 * up + 0.08 * left, base + 1.66 * up - 0.08 * left
    pts[5], pts[6] = base + 1.42 * up + 0.20 * left, base + 1.42 * up - 0.20 * left
    pts[7], pts[8] = base + 1.16 * up + 0.24 * left, base + 1.16 * up - 0.24 * left
    pts[9], pts[10] = base + 0.92 * up + 0.24 * left + 0.08 * fwd, base + 0.92 * up - 0.24 * left + 0.08 * fwd
    pts[11], pts[12] = base + 0.95 * up + 0.11 * left, base + 0.95 * up - 0.11 * left
    pts[13], pts[14] = base + 0.52 * up + 0.11 * left, base + 0.52 * up - 0.11 * left
    pts[15], pts[16] = base + 0.08 * up + 0.11 * left, base + 0.08 * up - 0.11 * left
    pts[17], pts[19] = base + 0.03 * up + 0.11 * left + 0.14 * fwd, base + 0.04 * up + 0.11 * left - 0.06 * fwd
    pts[20], pts[22] = base + 0.03 * up - 0.11 * left + 0.14 * fwd, base + 0.04 * up - 0.11 * left - 0.06 * fwd
    return pts


def smpl_poses_to_coco133(
    smpl_seq: list[tuple[np.ndarray, np.ndarray, np.ndarray]],
    R_align: np.ndarray,
    R_up: np.ndarray,
    scale: float,
    shift: np.ndarray,
    floor_y: float = 0.0,
    times: list[float] | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Convert EgoBody SMPL `(pelvis_w, global_orient, body_pose[23,3])` sequence to `[T, 133, 3]` joints."""
    T = len(smpl_seq)
    joints = np.zeros((T, 133, 3), dtype=np.float64)
    scores = np.ones((T, 133), dtype=np.float64)

    def _rod(v: np.ndarray) -> np.ndarray:
        R, _ = cv2.Rodrigues(np.asarray(v, dtype=np.float64).reshape(3))
        return R

    for fi, (pelvis_w, g_orient, b_pose) in enumerate(smpl_seq):
        pelvis = (R_up @ pelvis_w) * scale + shift
        R_body = R_align @ _rod(g_orient)

        # Spine chain: 3, 6, 9 -> b_pose[2], [5], [8]
        R_sp1 = R_body @ _rod(b_pose[2])
        sp1 = pelvis + R_sp1 @ np.array([0.0, 0.12, 0.0])
        R_sp2 = R_sp1 @ _rod(b_pose[5])
        sp2 = sp1 + R_sp2 @ np.array([0.0, 0.14, 0.0])
        R_sp3 = R_sp2 @ _rod(b_pose[8])
        sh_mid = sp2 + R_sp3 @ np.array([0.0, 0.16, 0.0])

        # Neck(12 -> 11) & Head(15 -> 14)
        R_nk = R_sp3 @ _rod(b_pose[11])
        neck = sh_mid + R_nk @ np.array([0.0, 0.09, 0.0])
        R_hd = R_nk @ _rod(b_pose[14])
        head_c = neck + R_hd @ np.array([0.0, 0.11, 0.0])
        nose = head_c + R_hd @ np.array([0.0, 0.01, 0.11])
        l_ear = head_c + R_hd @ np.array([0.08, 0.0, 0.0])
        r_ear = head_c + R_hd @ np.array([-0.08, 0.0, 0.0])

        # Left/Right Shoulders (SMPL 13/16/18/20 -> indices 12/15/17/19) & (14/17/19/21 -> 13/16/18/20)
        R_lcl = R_sp3 @ _rod(b_pose[12])
        l_sh = sh_mid + R_lcl @ np.array([0.19, 0.02, 0.0])
        R_la = R_lcl @ _rod(b_pose[15])
        l_el = l_sh + R_la @ np.array([0.26, 0.0, 0.0])
        R_lf = R_la @ _rod(b_pose[17])
        l_wr = l_el + R_lf @ np.array([0.25, 0.0, 0.0])
        R_lh = R_lf @ _rod(b_pose[19])
        l_tip = l_wr + R_lh @ np.array([0.11, 0.0, 0.0])

        R_rcl = R_sp3 @ _rod(b_pose[13])
        r_sh = sh_mid + R_rcl @ np.array([-0.19, 0.02, 0.0])
        R_ra = R_rcl @ _rod(b_pose[16])
        r_el = r_sh + R_ra @ np.array([-0.26, 0.0, 0.0])
        R_rf = R_ra @ _rod(b_pose[18])
        r_wr = r_el + R_rf @ np.array([-0.25, 0.0, 0.0])
        R_rh = R_rf @ _rod(b_pose[20])
        r_tip = r_wr + R_rh @ np.array([-0.11, 0.0, 0.0])

        # Left/Right Legs (SMPL 1/4/7/10 -> indices 0/3/6/9; 2/5/8/11 -> 1/4/7/10)
        l_hp = pelvis + R_body @ np.array([0.10, -0.05, 0.0])
        R_lu = R_body @ _rod(b_pose[0])
        l_kn = l_hp + R_lu @ np.array([0.0, -0.40, 0.0])
        R_ll = R_lu @ _rod(b_pose[3])
        l_ak = l_kn + R_ll @ np.array([0.0, -0.40, 0.0])
        R_lt = R_ll @ _rod(b_pose[6])
        l_toe = l_ak + R_lt @ np.array([0.0, -0.05, 0.14])
        l_heel = l_ak + R_lt @ np.array([0.0, -0.05, -0.04])

        r_hp = pelvis + R_body @ np.array([-0.10, -0.05, 0.0])
        R_ru = R_body @ _rod(b_pose[1])
        r_kn = r_hp + R_ru @ np.array([0.0, -0.40, 0.0])
        R_rl = R_ru @ _rod(b_pose[4])
        r_ak = r_kn + R_rl @ np.array([0.0, -0.40, 0.0])
        R_rt = R_rl @ _rod(b_pose[7])
        r_toe = r_ak + R_rt @ np.array([0.0, -0.05, 0.14])
        r_heel = r_ak + R_rt @ np.array([0.0, -0.05, -0.04])

        P = joints[fi]
        P[0], P[3], P[4] = nose, l_ear, r_ear
        P[5], P[6], P[7], P[8], P[9], P[10] = l_sh, r_sh, l_el, r_el, l_wr, r_wr
        P[11], P[12], P[13], P[14], P[15], P[16] = l_hp, r_hp, l_kn, r_kn, l_ak, r_ak
        P[17], P[19], P[20], P[22] = l_toe, l_heel, r_toe, r_heel
        P[100], P[121] = l_tip, r_tip

    use_times = times if times is not None and len(times) == T else [float(i) * 0.1 for i in range(T)]
    return smooth_and_floor_joints(use_times, joints, scores, floor_y=floor_y), scores
