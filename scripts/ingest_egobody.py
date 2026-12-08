"""EgoBody paired dataset (room mesh + calibrated Kinect cameras + 2-person SMPL mocap) -> Vault Sightline scene.

Run with gpu-env310:
  /home/h3r0-k1ll3r/Downloads/Kiroween/gpu-env310/bin/python scripts/ingest_egobody.py \
    --recording recording_20220315_S21_S30_05 --name ego_seminar
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import pickle
import re
import sys
import tempfile
import zipfile
from typing import Any

import cv2
import numpy as np
import trimesh

from ingest_common import CodedError, StageLogger, update_scene_manifest
from ingest_lidar import _preview_mesh, ingest_lidar
from pose_extract import smpl_poses_to_coco133
from pose_retarget import joints_to_mixamo_clip, save_motion_clip

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DEFAULT_EGO_DIR = os.path.abspath(os.path.join(REPO, "..", "video", "egobody"))

KINECT_PARAM_MAP = {
    "12": ("kinect_master", "Kinect 12 (Master)"),
    "11": ("kinect_sub_1", "Kinect 11 (Sub 1)"),
    "13": ("kinect_sub_2", "Kinect 13 (Sub 2)"),
    "14": ("kinect_sub_3", "Kinect 14 (Sub 3)"),
    "15": ("kinect_sub_4", "Kinect 15 (Sub 4)"),
}


def _rodrigues(vec: np.ndarray) -> np.ndarray:
    R, _ = cv2.Rodrigues(np.asarray(vec, dtype=np.float64).reshape(3))
    return R


def _load_recording_row(ego_dir: str, recording: str) -> dict[str, str]:
    csv_path = os.path.join(ego_dir, "data_info_release.csv")
    if not os.path.isfile(csv_path):
        raise CodedError("SHELL_INVALID", f"missing EgoBody metadata CSV: {csv_path}")
    with open(csv_path, encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        if r.get("recording_name") == recording:
            return r
    avail = [r.get("recording_name", "") for r in rows if r.get("recording_name")]
    raise CodedError("SHELL_INVALID", f"unknown EgoBody recording '{recording}'; sample: {', '.join(avail[:6])}")


def _extract_scene_obj(ego_dir: str, scene_name: str, tmp_dir: str) -> str:
    zip_path = os.path.join(ego_dir, "scene_mesh.zip")
    if not os.path.isfile(zip_path):
        raise CodedError("SHELL_INVALID", f"missing scene_mesh.zip in {ego_dir}")
    prefix = f"scene_mesh/{scene_name}/"
    with zipfile.ZipFile(zip_path) as zf:
        members = [m for m in zf.namelist() if m.startswith(prefix) and not m.endswith("/")]
        if not members:
            raise CodedError("SHELL_INVALID", f"scene '{scene_name}' not found inside scene_mesh.zip")
        for m in members:
            zf.extract(m, tmp_dir)
    obj_path = os.path.join(tmp_dir, "scene_mesh", scene_name, f"{scene_name}.obj")
    if not os.path.isfile(obj_path):
        objs = [m for m in members if m.lower().endswith(".obj")]
        if not objs:
            raise CodedError("SHELL_INVALID", f"no .obj file inside scene_mesh/{scene_name}")
        obj_path = os.path.join(tmp_dir, objs[0])
    return obj_path


def _load_kinect_transforms(ego_dir: str, recording: str, scene_name: str) -> tuple[np.ndarray, dict[str, np.ndarray]]:
    cal_zip = os.path.join(ego_dir, "calibrations.zip")
    if not os.path.isfile(cal_zip):
        raise CodedError("SHELL_INVALID", f"missing calibrations.zip in {ego_dir}")
    with zipfile.ZipFile(cal_zip) as zf:
        k2w_path = f"calibrations/{recording}/cal_trans/kinect12_to_world/{scene_name}.json"
        if k2w_path not in zf.namelist():
            raise CodedError("CAMERA_INVALID", f"missing kinect12_to_world transform: {k2w_path}")
        k2w = np.asarray(json.loads(zf.read(k2w_path))["trans"], dtype=np.float64)
        cams: dict[str, np.ndarray] = {"12": k2w}
        for kid in ["11", "13", "14", "15"]:
            sub_p = f"calibrations/{recording}/cal_trans/kinect_{kid}to12_color.json"
            if sub_p in zf.namelist():
                T_to_12 = np.asarray(json.loads(zf.read(sub_p))["trans"], dtype=np.float64)
                cams[kid] = k2w @ T_to_12
    return k2w, cams


def _load_kinect_intrinsics(ego_dir: str) -> dict[str, dict[str, Any]]:
    cam_zip = os.path.join(ego_dir, "kinect_cam_params.zip")
    if not os.path.isfile(cam_zip):
        return {}
    out: dict[str, dict[str, Any]] = {}
    with zipfile.ZipFile(cam_zip) as zf:
        for kid, (folder, _) in KINECT_PARAM_MAP.items():
            p = f"kinect_cam_params/{folder}/Color.json"
            if p in zf.namelist():
                out[kid] = json.loads(zf.read(p))
    return out


def _smpl_frame_num(path: str) -> int | None:
    m = re.search(r"frame_(\d+)/[^/]+\.pkl$", path)
    return int(m.group(1)) if m else None


def _parse_smpl_zip(
    zip_path: str,
    recording: str,
    k2w: np.ndarray,
    R_up: np.ndarray,
    shift: np.ndarray,
    scale: float,
    step: int,
    base_frame: int,
    shell_size: list[float],
    fps: float,
    max_sec: float | None,
) -> list[dict[str, Any]]:
    if not os.path.isfile(zip_path):
        raise CodedError("SAMPLES_INVALID", f"missing SMPL archive: {zip_path}")

    R_align = R_up @ k2w[:3, :3]
    W, H, D = shell_size
    frames_out: list[dict[str, Any]] = []
    smpl_seq: list[tuple[np.ndarray, np.ndarray, np.ndarray]] = []
    last_t_ms = -1000
    min_dt_ms = 1000.0 / fps

    with zipfile.ZipFile(zip_path) as zf:
        candidates = []
        for name in zf.namelist():
            if recording in name and name.endswith(".pkl"):
                fn = _smpl_frame_num(name)
                if fn is not None:
                    candidates.append((fn, name))
        candidates.sort(key=lambda x: x[0])
        if not candidates:
            raise CodedError("SAMPLES_INVALID", f"no SMPL pkl frames for {recording} in {os.path.basename(zip_path)}")

        for fn, name in candidates[::step]:
            t_sec = round((fn - base_frame) / 30.0, 3)
            if t_sec < 0.0:
                continue
            if max_sec is not None and t_sec > max_sec:
                break
            t_ms = round(t_sec * 1000.0)
            if t_ms <= last_t_ms or (last_t_ms >= 0 and (t_ms - last_t_ms) - min_dt_ms <= -1.0):
                continue

            data = pickle.loads(zf.read(name))
            transl = np.asarray(data["transl"], dtype=np.float64).reshape(3)
            pelvis_w = (k2w @ np.append(transl, 1.0))[:3]
            pelvis = (R_up @ pelvis_w) * scale + shift

            g_orient = np.asarray(data["global_orient"], dtype=np.float64).reshape(3)
            b_pose = np.asarray(data["body_pose"], dtype=np.float64).reshape(23, 3)
            smpl_seq.append((pelvis_w, g_orient, b_pose))

            R_body = R_align @ _rodrigues(g_orient)
            fwd = R_body @ np.array([0.0, 0.0, 1.0])
            left_v = R_body @ np.array([1.0, 0.0, 0.0])

            f_xz = math.hypot(float(fwd[0]), float(fwd[2]))
            heading = round(math.degrees(math.atan2(float(-fwd[0]), float(-fwd[2]))), 1) if f_xz > 1e-4 else 0.0

            # SMPL joints: 3, 6, 9 (spine), 12 (neck), 15 (head) -> indices 2, 5, 8, 11, 14 in body_pose
            R_head = R_body @ _rodrigues(b_pose[2]) @ _rodrigues(b_pose[5]) @ _rodrigues(b_pose[8]) @ _rodrigues(b_pose[11]) @ _rodrigues(b_pose[14])
            hfwd = R_head @ np.array([0.0, 0.0, 1.0])
            hf_xz = math.hypot(float(hfwd[0]), float(hfwd[2]))
            head_yaw = round(math.degrees(math.atan2(float(-hfwd[0]), float(-hfwd[2]))), 1) if hf_xz > 1e-4 else heading
            head_pitch = round(math.degrees(math.asin(max(-0.99, min(0.99, float(hfwd[1]))))), 1)

            # Simple shoulder -> elbow -> wrist FK relative to pelvis for realistic left/right hand rays
            R_spine_top = R_body @ _rodrigues(b_pose[2]) @ _rodrigues(b_pose[5]) @ _rodrigues(b_pose[8])
            shoulder_mid = pelvis + R_spine_top @ np.array([0.0, 0.36, -0.02])

            R_l = R_spine_top @ _rodrigues(b_pose[12]) @ _rodrigues(b_pose[15])
            l_el = shoulder_mid + R_spine_top @ np.array([0.19, 0.03, 0.0]) + R_l @ np.array([0.25, 0.0, 0.0])
            l_wr = l_el + (R_l @ _rodrigues(b_pose[17])) @ np.array([0.24, 0.0, 0.0])

            R_r = R_spine_top @ _rodrigues(b_pose[13]) @ _rodrigues(b_pose[16])
            r_el = shoulder_mid + R_spine_top @ np.array([-0.19, 0.03, 0.0]) + R_r @ np.array([-0.25, 0.0, 0.0])
            r_wr = r_el + (R_r @ _rodrigues(b_pose[18])) @ np.array([-0.24, 0.0, 0.0])

            def clamp_hand(p: np.ndarray) -> list[float]:
                return [
                    round(max(0.05, min(W - 0.05, float(p[0]))), 3),
                    round(max(0.05, min(H - 0.05, float(p[1]))), 3),
                    round(max(0.05, min(D - 0.05, float(p[2]))), 3),
                ]

            # Fall back cleanly if wrists fall outside bounds
            if np.linalg.norm(l_wr - pelvis) > 1.3:
                l_wr = pelvis + 0.24 * left_v + 0.16 * fwd + np.array([0.0, 0.12, 0.0])
            if np.linalg.norm(r_wr - pelvis) > 1.3:
                r_wr = pelvis - 0.24 * left_v + 0.16 * fwd + np.array([0.0, 0.12, 0.0])

            torso_p = pelvis + R_body @ np.array([0.0, 0.25, 0.0])
            head_p = pelvis + R_spine_top @ np.array([0.0, 0.56, 0.02])

            frames_out.append(
                {
                    "t": t_sec,
                    "floorPos": [round(float(pelvis[0]), 3), 0.0, round(float(pelvis[2]), 3)],
                    "headingDeg": heading,
                    "headYawDeg": head_yaw,
                    "headPitchDeg": head_pitch,
                    "torsoWorld": [
                        round(float(torso_p[0]), 3),
                        round(max(0.30, min(H - 0.20, float(torso_p[1]))), 3),
                        round(float(torso_p[2]), 3),
                    ],
                    "headWorld": [
                        round(float(head_p[0]), 3),
                        round(max(0.65, min(H - 0.05, float(head_p[1]))), 3),
                        round(float(head_p[2]), 3),
                    ],
                    "handsWorld": [clamp_hand(l_wr), clamp_hand(r_wr)],
                }
            )
            last_t_ms = t_ms

    return frames_out, smpl_seq


def ingest_egobody(
    ego_dir: str,
    recording: str,
    name: str,
    fps: float = 10.0,
    max_sec: float | None = None,
    scenes_dir: str | None = None,
) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
        raise CodedError("SHELL_INVALID", f"invalid scene name: {name}")
    if fps <= 0 or fps > 30:
        raise CodedError("SAMPLES_INVALID", f"fps must be in (0, 30] (got {fps})")

    row = _load_recording_row(ego_dir, recording)
    scene_name = row["scene_name"]
    k2w, cam_mats = _load_kinect_transforms(ego_dir, recording, scene_name)
    intrinsics = _load_kinect_intrinsics(ego_dir)

    scenes_root = scenes_dir or os.path.join(REPO, "app", "public", "scenes")
    out_dir = os.path.join(scenes_root, name)
    os.makedirs(out_dir, exist_ok=True)
    logger = StageLogger(os.path.join(out_dir, "ingest_stages.jsonl"))
    logger.log("egobody_start", recording=recording, scene=scene_name, name=name, fps=fps)

    with tempfile.TemporaryDirectory() as td:
        obj_path = _extract_scene_obj(ego_dir, scene_name, td)
        report = ingest_lidar(
            scan=obj_path,
            name=name,
            scale=1.0,
            scenes_dir=scenes_root,
            basis_label="EGOBODY_METRIC",
        )

    shell_path = os.path.join(out_dir, "room-shell.json")
    with open(shell_path, encoding="utf-8") as f:
        shell_doc = json.load(f)

    align = shell_doc["alignTransform"]
    R_up = np.asarray(align["R"], dtype=np.float64)
    shift = np.asarray(align["shift"], dtype=np.float64)
    scale = float(align["scale"])

    # Convert EgoBody Kinect cameras to aligned room coordinates
    raw_cams: list[dict[str, Any]] = []
    for kid in ["12", "11", "13", "14", "15"]:
        if kid not in cam_mats:
            continue
        Tw = cam_mats[kid]
        pos = (R_up @ Tw[:3, 3]) * scale + shift
        fwd = R_up @ (Tw[:3, :3] @ np.array([0.0, 0.0, 1.0]))
        norm = float(np.linalg.norm(fwd))
        if norm > 1e-6:
            fwd = fwd / norm
        pitch = round(math.degrees(math.asin(max(-1.0, min(1.0, float(fwd[1]))))), 1)
        yaw = round(math.degrees(math.atan2(float(-fwd[0]), float(-fwd[2]))), 1)
        intr = intrinsics.get(kid) or intrinsics.get("12") or {}
        fy = float(intr.get("f", [918.2, 918.2])[1])
        vfov = round(2.0 * math.degrees(math.atan(1080.0 / (2.0 * fy))), 1)
        _, label = KINECT_PARAM_MAP.get(kid, (kid, f"Kinect {kid}"))
        raw_cams.append(
            {
                "id": f"kinect_{kid}",
                "label": label,
                "position": [round(float(pos[0]), 3), round(float(pos[1]), 3), round(float(pos[2]), 3)],
                "yawDeg": yaw,
                "pitchDeg": pitch,
                "rollDeg": 0.0,
                "fovDeg": vfov,
                "resolution": [1920, 1080],
                "basis": f"EgoBody calibrated ({recording})",
            }
        )

    # Expand shell bounds slightly if any real Kinect mount sits on/outside quantile-clipped wall
    W, H, D = [float(x) for x in shell_doc["shell"]["size"]]
    min_x = min([0.0] + [c["position"][0] - 0.15 for c in raw_cams])
    min_z = min([0.0] + [c["position"][2] - 0.15 for c in raw_cams])
    dx_fix = max(0.0, -min_x)
    dz_fix = max(0.0, -min_z)

    if dx_fix > 0.0 or dz_fix > 0.0:
        shift = shift + np.array([dx_fix, 0.0, dz_fix])
        glb_path = os.path.join(out_dir, "scene.glb")
        glb_scene = trimesh.load(glb_path, force="scene")
        glb_scene.apply_translation([dx_fix, 0.0, dz_fix])
        glb_scene.export(glb_path)
        for c in raw_cams:
            c["position"] = [round(c["position"][0] + dx_fix, 3), c["position"][1], round(c["position"][2] + dz_fix, 3)]
        for fbox in shell_doc["furniture"]:
            fbox["min"] = [round(fbox["min"][0] + dx_fix, 3), fbox["min"][1], round(fbox["min"][2] + dz_fix, 3)]
            fbox["max"] = [round(fbox["max"][0] + dx_fix, 3), fbox["max"][1], round(fbox["max"][2] + dz_fix, 3)]
        W += dx_fix
        D += dz_fix
        shell_doc["alignTransform"]["shift"] = [round(float(v), 5) for v in shift]

    max_cx = max([W] + [c["position"][0] + 0.15 for c in raw_cams])
    max_cy = max([H] + [c["position"][1] + 0.15 for c in raw_cams])
    max_cz = max([D] + [c["position"][2] + 0.15 for c in raw_cams])
    W = round(max_cx, 3)
    H = round(max_cy, 3)
    D = round(max_cz, 3)
    shell_doc["shell"]["size"] = [W, H, D]
    shell_doc["shell"]["max"] = [W, H, D]
    shell_doc["shell"]["surfaces"]["ceiling"]["y"] = H

    # Ensure calibrated cameras never collide with tripod proxy boxes derived from mesh vertices
    kept_furn = []
    removed_tripod = []
    for fbox in shell_doc["furniture"]:
        hits_cam = any(
            (fbox["min"][0] - 0.08 <= c["position"][0] <= fbox["max"][0] + 0.08)
            and (fbox["min"][1] - 0.08 <= c["position"][1] <= fbox["max"][1] + 0.08)
            and (fbox["min"][2] - 0.08 <= c["position"][2] <= fbox["max"][2] + 0.08)
            for c in raw_cams
        )
        if hits_cam:
            removed_tripod.append(fbox["id"])
        else:
            kept_furn.append(fbox)

    shell_doc["furniture"] = kept_furn
    shell_doc["cameras"] = raw_cams
    margin = min(0.25, W * 0.15, D * 0.15)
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
    shell_doc["walkableFloor"] = {
        "outer": [[margin, margin], [W - margin, margin], [W - margin, D - margin], [margin, D - margin]],
        "holesRectXZ": [h for h in holes if h[2] > h[0] + 0.05 and h[3] > h[1] + 0.05],
        "basis": "derived from EgoBody room mesh + calibrated Kinect extrinsics",
    }
    shell_doc["generator"]["recording"] = recording
    shell_doc["generator"]["egobodyScene"] = scene_name
    with open(shell_path, "w", encoding="utf-8") as f:
        json.dump(shell_doc, f, indent=2)

    # Re-render top-down preview with calibrated Kinect cameras
    glb_loaded = trimesh.load(os.path.join(out_dir, "scene.glb"), force="scene")
    verts_all = np.vstack([m.vertices for m in glb_loaded.dump() if len(m.vertices) > 0])
    _preview_mesh(verts_all, shell_doc, os.path.join(out_dir, "preview.png"))

    step = max(1, round(30.0 / fps))
    eff_fps = round(30.0 / step, 4)
    base_frame = int(row.get("start_frame") or 0)

    wearer_frames, wearer_smpl = _parse_smpl_zip(
        os.path.join(ego_dir, "smpl_camera_wearer_val.zip"),
        recording, k2w, R_up, shift, scale, step, base_frame, [W, H, D], eff_fps, max_sec
    )
    inter_frames, inter_smpl = _parse_smpl_zip(
        os.path.join(ego_dir, "smpl_interactee_val.zip"),
        recording, k2w, R_up, shift, scale, step, base_frame, [W, H, D], eff_fps, max_sec
    )

    subjects = [
        {"id": "subject_wearer", "label": "Subject A (FPV Wearer)", "frames": wearer_frames},
        {"id": "subject_interactee", "label": "Subject B (Interactee)", "frames": inter_frames},
    ]
    R_align = R_up @ k2w[:3, :3]
    for subj, smpl_seq in ((subjects[0], wearer_smpl), (subjects[1], inter_smpl)):
        if smpl_seq and subj["frames"]:
            times_s = [float(fr["t"]) for fr in subj["frames"]]
            joints_w, _ = smpl_poses_to_coco133(smpl_seq, R_align, R_up, scale, shift, floor_y=0.0, times=times_s)
            clip = joints_to_mixamo_clip(times_s, joints_w, subj["id"], fps=eff_fps)
            subj["motionClipFile"] = save_motion_clip(out_dir, subj["id"], clip)
    dur = max([1.0] + [fr["t"] for s in subjects for fr in s["frames"]])
    scenario_doc = {
        "format": "vault-sightline-shadow scenario v1",
        "units": "metres, seconds, degrees",
        "durationSec": round(dur, 2),
        "hz": eff_fps,
        "scaleRef": shell_doc["pointsTransform"]["scaleRef"],
        "handsOrder": ["left", "right"],
        "note": f"Real EgoBody recording {recording} in {scene_name} (Kinect + SMPL ground truth).",
        "occluders": [],
        "subjects": subjects,
    }
    scen_path = os.path.join(out_dir, "scenario.json")
    with open(scen_path, "w", encoding="utf-8") as f:
        json.dump(scenario_doc, f, indent=2)

    report["source"] = f"{recording} ({scene_name})"
    report["kind"] = "egobody_glb"
    report["clusters"] = len(kept_furn)
    report["hasScenario"] = True
    with open(os.path.join(out_dir, "ingest_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    update_scene_manifest(scenes_root, report)
    logger.log(
        "egobody_export",
        cameras=len(raw_cams),
        removed_tripods=removed_tripod,
        wearer_frames=len(wearer_frames),
        inter_frames=len(inter_frames),
        durationSec=scenario_doc["durationSec"],
    )
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="Ingest an EgoBody sequence (room mesh + Kinect cameras + 2 SMPL subjects).")
    ap.add_argument("--egobody-dir", default=DEFAULT_EGO_DIR)
    ap.add_argument("--recording", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--fps", type=float, default=10.0)
    ap.add_argument("--max-sec", type=float, default=None)
    ap.add_argument("--scenes-dir", default=None)
    args = ap.parse_args()
    rep = ingest_egobody(
        ego_dir=args.egobody_dir,
        recording=args.recording,
        name=args.name,
        fps=args.fps,
        max_sec=args.max_sec,
        scenes_dir=args.scenes_dir,
    )
    print(json.dumps(rep))


if __name__ == "__main__":
    try:
        main()
    except CodedError as exc:
        print(json.dumps({"error": exc.code, "message": exc.message}), file=sys.stderr)
        sys.exit(2)
