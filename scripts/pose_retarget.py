"""Shared 3D human pose extraction (multi-cam RTMW, mono RTMW3D, SMPL) & Mixamo bone retargeter.

Stage-logs structured stats and exports `motion_<subject_id>.json` clips compatible with `CON-RECON3D`
and Three.js r160 `AnimationClip` tracks for Mixamo `Xbot.glb`.
"""
from __future__ import annotations

import ctypes
import glob
import json
import math
import os
from typing import Any

import cv2
import numpy as np

_ORT_PRELOADED = False

# Canonical Mixamo Xbot rest root height above toe base when uniform-scaled to 1.75 m.
XBOT_REST_HIPS_Y = 1.058

# Mixamo bone names as bound by Three.js GLTFLoader (strips colons from `mixamorig:Hips` -> `mixamorigHips`).
MIXAMO_BONE_REST_DIR: dict[str, np.ndarray] = {
    "mixamorigSpine": np.array([0.0, 1.0, 0.0]),
    "mixamorigSpine1": np.array([0.0, 1.0, 0.0]),
    "mixamorigSpine2": np.array([0.0, 1.0, 0.0]),
    "mixamorigNeck": np.array([0.0, 1.0, 0.0]),
    "mixamorigHead": np.array([0.0, 1.0, 0.0]),
    "mixamorigLeftShoulder": np.array([1.0, 0.0, 0.0]),
    "mixamorigLeftArm": np.array([1.0, 0.0, 0.0]),
    "mixamorigLeftForeArm": np.array([1.0, 0.0, 0.0]),
    "mixamorigLeftHand": np.array([1.0, 0.0, 0.0]),
    "mixamorigRightShoulder": np.array([-1.0, 0.0, 0.0]),
    "mixamorigRightArm": np.array([-1.0, 0.0, 0.0]),
    "mixamorigRightForeArm": np.array([-1.0, 0.0, 0.0]),
    "mixamorigRightHand": np.array([-1.0, 0.0, 0.0]),
    "mixamorigLeftUpLeg": np.array([0.0, -1.0, 0.0]),
    "mixamorigLeftLeg": np.array([0.0, -1.0, 0.0]),
    "mixamorigLeftFoot": np.array([0.0, 0.0, 1.0]),
    "mixamorigRightUpLeg": np.array([0.0, -1.0, 0.0]),
    "mixamorigRightLeg": np.array([0.0, -1.0, 0.0]),
    "mixamorigRightFoot": np.array([0.0, 0.0, 1.0]),
}


def ensure_ort_cuda() -> None:
    """Preload venv CUDA 12 / cuDNN 8 shared libraries so onnxruntime-gpu 1.18 enables CUDAExecutionProvider."""
    global _ORT_PRELOADED
    if _ORT_PRELOADED:
        return
    site = os.path.dirname(os.path.dirname(np.__file__))
    libs = [
        "libcudart.so.12",
        "libcublasLt.so.12",
        "libcublas.so.12",
        "libcufft.so.11",
        "libcurand.so.10",
        "libcudnn.so.8",
        "libcudnn_ops_infer.so.8",
        "libcudnn_cnn_infer.so.8",
        "libcudnn_adv_infer.so.8",
    ]
    for name in libs:
        for path in sorted(glob.glob(os.path.join(site, "nvidia", "*", "lib", name))):
            try:
                ctypes.CDLL(path, mode=ctypes.RTLD_GLOBAL)
            except OSError:
                pass
    _ORT_PRELOADED = True


class OneEuroVectorFilter:
    """Adaptive exponential filter eliminating static jitter while keeping fast reaches crisp."""

    def __init__(self, freq: float = 10.0, min_cutoff: float = 1.4, beta: float = 0.08, d_cutoff: float = 1.0) -> None:
        self.freq = freq
        self.min_cutoff = min_cutoff
        self.beta = beta
        self.d_cutoff = d_cutoff
        self.x_prev: np.ndarray | None = None
        self.dx_prev: np.ndarray | None = None
        self.t_prev: float | None = None

    @staticmethod
    def _alpha(cutoff: float, dt: float) -> float:
        tau = 1.0 / (2.0 * math.pi * max(1e-4, cutoff))
        return 1.0 / (1.0 + tau / max(1e-4, dt))

    def __call__(self, x: np.ndarray, t: float) -> np.ndarray:
        x = np.asarray(x, dtype=np.float64)
        if self.x_prev is None or self.t_prev is None:
            self.x_prev = x.copy()
            self.dx_prev = np.zeros_like(x)
            self.t_prev = t
            return x.copy()
        dt = max(1e-3, t - self.t_prev)
        self.t_prev = t
        a_d = self._alpha(self.d_cutoff, dt)
        dx = (x - self.x_prev) / dt
        dx_hat = a_d * dx + (1.0 - a_d) * self.dx_prev
        speed = np.linalg.norm(dx_hat, axis=-1, keepdims=True)
        cutoff = self.min_cutoff + self.beta * speed
        tau = 1.0 / (2.0 * math.pi * np.maximum(1e-4, cutoff))
        a = 1.0 / (1.0 + tau / dt)
        x_hat = a * x + (1.0 - a) * self.x_prev
        self.x_prev = x_hat
        self.dx_prev = dx_hat
        return x_hat.copy()


def _norm(v: np.ndarray, fallback: np.ndarray | None = None) -> np.ndarray:
    n = float(np.linalg.norm(v))
    if n < 1e-6:
        return np.array([0.0, 1.0, 0.0] if fallback is None else fallback, dtype=np.float64)
    return v / n


def rotmat_to_quat_xyzw(R: np.ndarray) -> np.ndarray:
    """Convert 3x3 proper rotation matrix into unit quaternion [x, y, z, w]."""
    m = np.asarray(R, dtype=np.float64)
    tr = m[0, 0] + m[1, 1] + m[2, 2]
    if tr > 0.0:
        s = math.sqrt(tr + 1.0) * 2.0
        w = 0.25 * s
        x = (m[2, 1] - m[1, 2]) / s
        y = (m[0, 2] - m[2, 0]) / s
        z = (m[1, 0] - m[0, 1]) / s
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = math.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2.0
        w = (m[2, 1] - m[1, 2]) / s
        x = 0.25 * s
        y = (m[0, 1] + m[1, 0]) / s
        z = (m[0, 2] + m[2, 0]) / s
    elif m[1, 1] > m[2, 2]:
        s = math.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2.0
        w = (m[0, 2] - m[2, 0]) / s
        x = (m[0, 1] + m[1, 0]) / s
        y = 0.25 * s
        z = (m[1, 2] + m[2, 1]) / s
    else:
        s = math.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2.0
        w = (m[1, 0] - m[0, 1]) / s
        x = (m[0, 2] + m[2, 0]) / s
        y = (m[1, 2] + m[2, 1]) / s
        z = 0.25 * s
    q = np.array([x, y, z, w], dtype=np.float64)
    n = float(np.linalg.norm(q))
    return q / n if n > 1e-8 else np.array([0.0, 0.0, 0.0, 1.0])


def quat_to_rotmat(q: np.ndarray) -> np.ndarray:
    x, y, z, w = [float(v) for v in q]
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    return np.array(
        [
            [1.0 - 2.0 * (yy + zz), 2.0 * (xy - wz), 2.0 * (xz + wy)],
            [2.0 * (xy + wz), 1.0 - 2.0 * (xx + zz), 2.0 * (yz - wx)],
            [2.0 * (xz - wy), 2.0 * (yz + wx), 1.0 - 2.0 * (xx + yy)],
        ],
        dtype=np.float64,
    )


def quat_from_two_vectors(u: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Minimal-arc quaternion rotating unit vector u onto unit vector v ([x, y, z, w])."""
    u = _norm(u)
    v = _norm(v)
    dot = float(np.clip(np.dot(u, v), -1.0, 1.0))
    if dot > 0.999999:
        return np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float64)
    if dot < -0.999999:
        ortho = np.array([1.0, 0.0, 0.0]) if abs(u[0]) < 0.8 else np.array([0.0, 0.0, 1.0])
        axis = _norm(np.cross(u, ortho))
        return np.array([axis[0], axis[1], axis[2], 0.0], dtype=np.float64)
    c = np.cross(u, v)
    q = np.array([c[0], c[1], c[2], 1.0 + dot], dtype=np.float64)
    return q / float(np.linalg.norm(q))


def _camera_extrinsic_world_to_cv(cam: dict[str, Any]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (K 3x3, P 3x4 world->OpenCV, cam_pos) from Vault camera dict."""
    yaw = math.radians(float(cam["yawDeg"]))
    pitch = math.radians(float(cam["pitchDeg"]))
    roll = math.radians(float(cam.get("projRollDeg", cam.get("rollDeg", 0.0)) or 0.0))
    sy, cy, sp, cp = math.sin(yaw), math.cos(yaw), math.sin(pitch), math.cos(pitch)
    sr, cr = math.sin(roll), math.cos(roll)
    fwd = np.array([-sy * cp, sp, -cy * cp], dtype=np.float64)
    right0 = np.array([cy, 0.0, -sy], dtype=np.float64)
    up0 = np.array([sy * sp, cp, cy * sp], dtype=np.float64)
    # Match Three.js Euler(pitch, yaw, roll, 'YXZ'): roll rotates local right/up around local +Z
    right = cr * right0 + sr * up0
    up = -sr * right0 + cr * up0
    # OpenCV camera axes: +X right, +Y down (-up), +Z forward
    R_wc = np.vstack([right, -up, fwd])
    pos = np.asarray(cam["position"], dtype=np.float64)
    t_wc = -R_wc @ pos
    w, h = float(cam["resolution"][0]), float(cam["resolution"][1])
    fy = (h * 0.5) / math.tan(math.radians(float(cam["fovDeg"])) * 0.5)
    K = np.array([[fy, 0.0, w * 0.5], [0.0, fy, h * 0.5], [0.0, 0.0, 1.0]], dtype=np.float64)
    P = K @ np.hstack([R_wc, t_wc.reshape(3, 1)])
    return K, P, pos


def triangulate_point_multicam(obs: list[tuple[np.ndarray, float, float, float]]) -> np.ndarray | None:
    """Weighted DLT triangulation across >= 2 calibrated observations [(P_3x4, u, v, conf), ...]."""
    if len(obs) < 2:
        return None
    rows = []
    for P, u, v, conf in obs:
        w = max(0.05, math.sqrt(float(conf)))
        rows.append(w * (u * P[2, :] - P[0, :]))
        rows.append(w * (v * P[2, :] - P[1, :]))
    A = np.asarray(rows, dtype=np.float64)
    _, _, vt = np.linalg.svd(A)
    X_h = vt[-1]
    if abs(float(X_h[3])) < 1e-7:
        return None
    X = X_h[:3] / X_h[3]
    # Reject wild rays by median pixel reprojection check
    errs = []
    for P, u, v, _ in obs:
        pr = P @ np.append(X, 1.0)
        if pr[2] <= 0.15:
            return None
        errs.append(math.hypot(pr[0] / pr[2] - u, pr[1] / pr[2] - v))
    if np.median(errs) > 65.0:
        return None
    return X


def lift_rtmw3d_to_world(
    cam: dict[str, Any],
    kp3d: np.ndarray,
    kp2d: np.ndarray,
    scores: np.ndarray,
    floor_y: float = 0.0,
) -> np.ndarray | None:
    """Lift one person's RTMW3D output ([133,3] root-rel Z, [133,2] pixels) into metric room space."""
    yaw = math.radians(float(cam["yawDeg"]))
    pitch = math.radians(float(cam["pitchDeg"]))
    sy, cy, sp, cp = math.sin(yaw), math.cos(yaw), math.sin(pitch), math.cos(pitch)
    fwd = np.array([-sy * cp, sp, -cy * cp], dtype=np.float64)
    right = np.array([cy, 0.0, -sy], dtype=np.float64)
    up = np.array([sy * sp, cp, cy * sp], dtype=np.float64)
    cam_pos = np.asarray(cam["position"], dtype=np.float64)
    w, h = float(cam["resolution"][0]), float(cam["resolution"][1])
    fy = (h * 0.5) / math.tan(math.radians(float(cam["fovDeg"])) * 0.5)
    cx, cy_px = w * 0.5, h * 0.5

    # Anchor depth from visible ankle / heel / knee ray hitting floor plane
    ank_pts = [kp2d[i] for i in (15, 16, 19, 22) if scores[i] > 0.30]
    if ank_pts:
        fu, fv = np.mean(ank_pts, axis=0)
    else:
        fu, fv = float(np.mean(kp2d[:17, 0])), float(np.max(kp2d[:17, 1]))
    ray = fwd + ((fu - cx) / fy) * right - ((fv - cy_px) / fy) * up
    ray = _norm(ray, fallback=fwd)
    if ray[1] < -0.02:
        t_hit = (floor_y - float(cam_pos[1])) / float(ray[1])
        t_hit = max(0.8, min(22.0, t_hit))
    else:
        # Fallback height scaling from shoulder-to-ankle pixel height
        y_top = float(np.min(kp2d[[5, 6], 1]))
        y_bot = float(np.max(kp2d[[15, 16], 1])) if np.any(scores[[15, 16]] > 0.25) else float(np.max(kp2d[:17, 1]))
        px_h = max(40.0, y_bot - y_top)
        t_hit = max(1.0, min(20.0, (fy * 1.28) / px_h))

    p_anchor = cam_pos + t_hit * ray
    z_anchor = float(np.dot(p_anchor - cam_pos, fwd))
    hip_z_rel = float(0.5 * (kp3d[11, 2] + kp3d[12, 2]))
    ank_z_rel = float(np.mean([kp3d[i, 2] for i in (15, 16) if scores[i] > 0.25])) if np.any(scores[[15, 16]] > 0.25) else hip_z_rel
    z_root_cam = max(0.8, z_anchor + (hip_z_rel - ank_z_rel))

    pts = np.zeros((133, 3), dtype=np.float64)
    for j in range(133):
        dz = float(kp3d[j, 2] - hip_z_rel)
        zj = max(0.5, z_root_cam + dz)
        xj = ((float(kp2d[j, 0]) - cx) / fy) * zj
        yj = ((float(kp2d[j, 1]) - cy_px) / fy) * zj
        pts[j] = cam_pos + xj * right - yj * up + zj * fwd
    return pts


def smooth_and_floor_joints(
    times: list[float],
    joints_seq: np.ndarray,
    scores_seq: np.ndarray,
    floor_y: float = 0.0,
) -> np.ndarray:
    """Fill low-confidence joints, smooth temporally (OneEuro), and lock planted feet cleanly."""
    T = len(times)
    out = joints_seq.copy()
    if T == 0:
        return out

    # Temporal gap fill per joint for missing/low-conf (< 0.22) detections
    for j in range(out.shape[1]):
        valid = np.where((scores_seq[:, j] >= 0.22) & np.all(np.isfinite(out[:, j]), axis=1))[0]
        if len(valid) == 0:
            continue
        if len(valid) < T:
            for d in range(3):
                out[:, j, d] = np.interp(times, [times[k] for k in valid], out[valid, j, d])

    # Apply One-Euro filter across joints
    flt = OneEuroVectorFilter(freq=10.0, min_cutoff=1.35, beta=0.06)
    for i, t in enumerate(times):
        out[i] = flt(out[i], float(t))

    # Ground lock & foot-skate clamping on ankles (15, 16)
    for i in range(T):
        ank_y = min(float(out[i, 15, 1]), float(out[i, 16, 1]))
        shift_y = (floor_y + 0.085) - ank_y
        # Keep realistic pelvis-to-ankle leg drop while resting soles on floor
        out[i, :, 1] += shift_y

    # Gentle planted-foot XZ stabilization when ankle speed < 0.22 m/s near floor
    for foot_idx, toe_idx in ((15, 17), (16, 20)):
        anchor: np.ndarray | None = None
        for i in range(1, T):
            dt = max(1e-3, times[i] - times[i - 1])
            spd = float(np.linalg.norm(out[i, foot_idx, [0, 2]] - out[i - 1, foot_idx, [0, 2]])) / dt
            h_above = float(out[i, foot_idx, 1] - floor_y)
            if h_above < 0.14 and spd < 0.24:
                if anchor is None:
                    anchor = out[i - 1, foot_idx, [0, 2]].copy()
                else:
                    out[i, foot_idx, [0, 2]] = 0.72 * anchor + 0.28 * out[i, foot_idx, [0, 2]]
                    out[i, toe_idx, [0, 2]] = 0.65 * (out[i, toe_idx, [0, 2]] - out[i - 1, toe_idx, [0, 2]]) + out[i - 1, toe_idx, [0, 2]]
            else:
                anchor = None

    return out


def joints_to_mixamo_clip(
    times: list[float],
    joints_seq: np.ndarray,
    subject_id: str,
    fps: float = 10.0,
) -> dict[str, Any]:
    """Convert `[T, >=23, 3]` COCO-Wholebody world 3D joints into full Mixamo quaternion animation tracks.

    Note: assumes Xbot `Armature` stands at identity rotation (`+Z` forward, `+X` Left, `+Y` Up) while
    `rootPositions` places the root group in exact world metres (`(hips_x, floor_y + crouch_dy, hips_z)`).
    """
    T = len(times)
    if T == 0:
        return {"name": f"motion_{subject_id}", "fps": fps, "times": [], "rootPositions": [], "tracks": []}

    bone_names = ["mixamorigHips", *MIXAMO_BONE_REST_DIR.keys()]
    quats_by_bone: dict[str, list[float]] = {b: [] for b in bone_names}
    root_positions: list[float] = []

    def _orient_child(parent_R: np.ndarray, rest_dir: np.ndarray, target_world: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        t_loc = parent_R.T @ _norm(target_world)
        q_loc = quat_from_two_vectors(rest_dir, t_loc)
        child_R = parent_R @ quat_to_rotmat(q_loc)
        return q_loc, child_R

    # Measure upright rest pelvis height cleanly from first standing/max-tall sample (fallback XBOT_REST_HIPS_Y)
    hip_mids = 0.5 * (joints_seq[:, 11] + joints_seq[:, 12])
    ank_mins = np.minimum(joints_seq[:, 15, 1], joints_seq[:, 16, 1])
    leg_heights = np.maximum(0.35, hip_mids[:, 1] - ank_mins)
    upright_leg = float(np.percentile(leg_heights, 90))
    scale_to_xbot = 0.98 / max(0.45, upright_leg)

    for i in range(T):
        P = joints_seq[i]
        l_hip, r_hip = P[11], P[12]
        l_sh, r_sh = P[5], P[6]
        hip_mid = 0.5 * (l_hip + r_hip)
        sh_mid = 0.5 * (l_sh + r_sh)

        # World pelvis placement: exact XZ, plus vertical crouch drop proportional to leg compression
        crouch_drop = (float(leg_heights[i]) - upright_leg) * min(1.15, scale_to_xbot)
        root_y = max(-0.72, min(0.25, crouch_drop))
        root_positions.extend([round(float(hip_mid[0]), 4), round(root_y, 4), round(float(hip_mid[2]), 4)])

        # Root orientation R_hips: +X Left, +Y SpineUp, +Z Forward
        x_hip = _norm(l_hip - r_hip, fallback=np.array([1.0, 0.0, 0.0]))
        y_up = _norm(sh_mid - hip_mid, fallback=np.array([0.0, 1.0, 0.0]))
        z_fwd = _norm(np.cross(x_hip, y_up), fallback=np.array([0.0, 0.0, 1.0]))
        y_up = _norm(np.cross(z_fwd, x_hip))
        R_hips = np.column_stack([x_hip, y_up, z_fwd])
        q_hips = rotmat_to_quat_xyzw(R_hips)
        quats_by_bone["mixamorigHips"].extend(np.round(q_hips, 5).tolist())

        # Spine -> Spine1 -> Spine2: blend chest axis cleanly onto sh_mid - hip_mid & shoulder left axis
        x_sh = _norm(l_sh - r_sh, fallback=x_hip)
        z_sh = _norm(np.cross(x_sh, y_up), fallback=z_fwd)
        x_sh = _norm(np.cross(y_up, z_sh))
        R_chest = np.column_stack([x_sh, y_up, z_sh])
        R_rel_chest = R_hips.T @ R_chest
        # Distribute twist/lean across the 3 spine joints via power weighting (1/3 each via slerp from identity)
        q_chest = rotmat_to_quat_xyzw(R_rel_chest)
        # Approximate 1/3 fraction of small relative chest rotation by slerp(identity, q_chest, 1/3)
        if q_chest[3] < 0:
            q_chest = -q_chest
        ang = 2.0 * math.acos(min(1.0, max(-1.0, float(q_chest[3]))))
        if ang > 1e-4:
            ax = q_chest[:3] / math.sin(ang * 0.5)
            s_a = math.sin((ang / 3.0) * 0.5)
            q_step = np.array([ax[0] * s_a, ax[1] * s_a, ax[2] * s_a, math.cos((ang / 3.0) * 0.5)])
        else:
            q_step = np.array([0.0, 0.0, 0.0, 1.0])
        R_cur = R_hips
        for sp_name in ("mixamorigSpine", "mixamorigSpine1", "mixamorigSpine2"):
            quats_by_bone[sp_name].extend(np.round(q_step, 5).tolist())
            R_cur = R_cur @ quat_to_rotmat(q_step)
        R_sp2 = R_cur

        # Neck & Head from shoulder midpoint -> nose / ears
        head_top = 0.5 * (P[3] + P[4]) if (np.linalg.norm(P[3] - P[4]) > 0.05) else P[0]
        if np.linalg.norm(head_top - sh_mid) < 0.08:
            head_top = sh_mid + y_up * 0.25
        # Split half neck + half head lean, plus head facing nose direction
        neck_mid = sh_mid + 0.55 * (head_top - sh_mid)
        q_neck, R_neck = _orient_child(R_sp2, MIXAMO_BONE_REST_DIR["mixamorigNeck"], neck_mid - sh_mid)
        quats_by_bone["mixamorigNeck"].extend(np.round(q_neck, 5).tolist())

        face_fwd = _norm(P[0] - head_top, fallback=z_sh)
        h_up = _norm(head_top - neck_mid, fallback=y_up)
        h_left = _norm(np.cross(h_up, face_fwd), fallback=x_sh)
        face_fwd = _norm(np.cross(h_left, h_up))
        R_head_world = np.column_stack([h_left, h_up, face_fwd])
        q_head = rotmat_to_quat_xyzw(R_neck.T @ R_head_world)
        quats_by_bone["mixamorigHead"].extend(np.round(q_head, 5).tolist())

        # Arms (Left + Right): slight clavicle follow + Arm + ForeArm + Hand
        for side, sh_i, el_i, wr_i, hand_tip_i, b_sh, b_arm, b_fore, b_hand, sign_x in (
            ("L", 5, 7, 9, 100, "mixamorigLeftShoulder", "mixamorigLeftArm", "mixamorigLeftForeArm", "mixamorigLeftHand", 1.0),
            ("R", 6, 8, 10, 121, "mixamorigRightShoulder", "mixamorigRightArm", "mixamorigRightForeArm", "mixamorigRightHand", -1.0),
        ):
            sh_vec = P[sh_i] - sh_mid
            q_sh_b, R_sh_b = _orient_child(R_sp2, MIXAMO_BONE_REST_DIR[b_sh], 0.7 * (R_sp2[:, 0] * sign_x) + 0.3 * _norm(sh_vec))
            quats_by_bone[b_sh].extend(np.round(q_sh_b, 5).tolist())

            u_arm = P[el_i] - P[sh_i]
            f_arm = P[wr_i] - P[el_i]
            q_arm, R_arm = _orient_child(R_sh_b, MIXAMO_BONE_REST_DIR[b_arm], u_arm)
            quats_by_bone[b_arm].extend(np.round(q_arm, 5).tolist())

            q_fore, R_fore = _orient_child(R_arm, MIXAMO_BONE_REST_DIR[b_fore], f_arm)
            quats_by_bone[b_fore].extend(np.round(q_fore, 5).tolist())

            hand_dir = (P[hand_tip_i] - P[wr_i]) if P.shape[0] > hand_tip_i else f_arm
            if np.linalg.norm(hand_dir) < 0.04:
                hand_dir = f_arm
            q_hnd, _ = _orient_child(R_fore, MIXAMO_BONE_REST_DIR[b_hand], hand_dir)
            quats_by_bone[b_hand].extend(np.round(q_hnd, 5).tolist())

        # Legs (Left + Right): UpLeg + Leg + Foot (COCO-Wholebody toes: 17=L, 20=R; heels: 19=L, 22=R)
        for hp_i, kn_i, ak_i, toe_i, hl_i, b_up, b_leg, b_ft in (
            (11, 13, 15, 17, 19, "mixamorigLeftUpLeg", "mixamorigLeftLeg", "mixamorigLeftFoot"),
            (12, 14, 16, 20, 22, "mixamorigRightUpLeg", "mixamorigRightLeg", "mixamorigRightFoot"),
        ):
            thigh = P[kn_i] - P[hp_i]
            shin = P[ak_i] - P[kn_i]
            q_up, R_up = _orient_child(R_hips, MIXAMO_BONE_REST_DIR[b_up], thigh)
            quats_by_bone[b_up].extend(np.round(q_up, 5).tolist())

            q_lg, R_lg = _orient_child(R_up, MIXAMO_BONE_REST_DIR[b_leg], shin)
            quats_by_bone[b_leg].extend(np.round(q_lg, 5).tolist())

            ft_dir = P[toe_i] - P[hl_i]
            if np.linalg.norm(ft_dir) < 0.05:
                ft_dir = z_fwd
            # Keep foot horizontal component cleanly aligned along ground/toe direction
            ft_flat = _norm(np.array([ft_dir[0], ft_dir[1] * 0.35, ft_dir[2]]), fallback=z_fwd)
            q_ft, _ = _orient_child(R_lg, MIXAMO_BONE_REST_DIR[b_ft], ft_flat)
            quats_by_bone[b_ft].extend(np.round(q_ft, 5).tolist())

    tracks = [
        {"name": f"{bname}.quaternion", "type": "quaternion", "values": vals}
        for bname, vals in quats_by_bone.items()
    ]
    return {
        "name": f"motion_{subject_id}",
        "fps": fps,
        "times": [round(float(t), 4) for t in times],
        "rootPositions": root_positions,
        "tracks": tracks,
    }


def video_orientation_deg(cap: cv2.VideoCapture) -> int:
    """Return clockwise rotation degrees (0, 90, 180, 270) from stream orientation metadata."""
    try:
        meta = int(round(float(cap.get(cv2.CAP_PROP_ORIENTATION_META) or 0.0))) % 360
    except Exception:
        return 0
    return meta if meta in (90, 180, 270) else 0


def rotate_frame_upright(bgr: np.ndarray, rot_deg: int) -> np.ndarray:
    """Rotate decoded OpenCV frame into upright orientation when stream metadata requires it."""
    if rot_deg == 90:
        return cv2.rotate(bgr, cv2.ROTATE_90_CLOCKWISE)
    if rot_deg == 180:
        return cv2.rotate(bgr, cv2.ROTATE_180)
    if rot_deg == 270:
        return cv2.rotate(bgr, cv2.ROTATE_90_COUNTERCLOCKWISE)
    return bgr


def save_motion_clip(scene_dir: str, subject_id: str, clip: dict[str, Any]) -> str:
    fname = f"motion_{subject_id}.json"
    out_path = os.path.join(scene_dir, fname)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(clip, f)
    return fname
