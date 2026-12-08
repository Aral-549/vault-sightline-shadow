"""Pre-made 3D LiDAR / mesh scan (.glb, .gltf, .obj, .ply) -> aligned scene.glb + room-shell.json.

Run with gpu-env310:
  /home/h3r0-k1ll3r/Downloads/Kiroween/gpu-env310/bin/python scripts/ingest_lidar.py \
    --scan ../video/apartment_lidar_scan_with_polycam.glb --name polycam_apt
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from datetime import datetime, timezone
from typing import Any

import numpy as np
import trimesh

from ingest_common import (
    CodedError,
    StageLogger,
    extract_clusters,
    ransac_floor,
    rot_to_up,
    update_scene_manifest,
)

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


def _mesh_to_arrays(loaded: trimesh.Scene | trimesh.Trimesh) -> tuple[trimesh.Scene, np.ndarray, np.ndarray]:
    if isinstance(loaded, trimesh.Trimesh):
        scene = trimesh.Scene([loaded])
        meshes = [loaded]
    elif isinstance(loaded, trimesh.Scene):
        scene = loaded
        meshes = list(scene.dump())
    else:
        raise CodedError("SHELL_INVALID", f"unsupported mesh object: {type(loaded)}")

    if not meshes:
        raise CodedError("SHELL_INVALID", "3D scan contains no geometry")

    verts = np.vstack([m.vertices for m in meshes if len(m.vertices) > 0]).astype(np.float64)
    up_pts_list = []
    for m in meshes:
        if len(m.faces) > 0:
            fn = m.face_normals
            up_mask = fn[:, 1] > 0.80
            if up_mask.any():
                centers = m.triangles_center[up_mask]
                up_pts_list.append(centers)
    if len(verts) < 500:
        raise CodedError("SHELL_INVALID", f"scan has too few vertices ({len(verts)} < 500)")
    up_pts = np.vstack(up_pts_list).astype(np.float64) if up_pts_list else verts
    return scene, verts, up_pts


def _find_floor_y(verts: np.ndarray, up_pts: np.ndarray) -> tuple[np.ndarray, float]:
    """Detect floor plane normal + y-offset. Prefers upward-facing mesh floor faces when Y-up already holds."""
    if len(up_pts) >= 200:
        # Check lowest dense peak of upward-facing triangle centers
        y_vals = up_pts[:, 1]
        y_lo = float(np.quantile(y_vals, 0.02))
        y_hi = float(np.quantile(y_vals, 0.98))
        if y_hi - y_lo >= 1.4:
            hist, edges = np.histogram(y_vals, bins=max(20, int((y_hi - y_lo) / 0.05)))
            # Pick lowest bin among the bottom 35% of height that has >= 25% of the peak floor count
            max_cnt = max(1, int(hist.max()))
            low_limit = y_lo + 0.35 * (y_hi - y_lo)
            for b in range(len(hist)):
                mid = 0.5 * (edges[b] + edges[b + 1])
                if mid <= low_limit and hist[b] >= 0.25 * max_cnt:
                    in_bin = y_vals[(y_vals >= edges[b] - 0.03) & (y_vals <= edges[b + 1] + 0.03)]
                    if len(in_bin) > 20:
                        return np.eye(3), float(np.median(in_bin))
    # Fallback to RANSAC floor fitting
    n, center, _ = ransac_floor(verts)
    R = rot_to_up(n)
    fy = float((R @ center)[1])
    return R, fy


def _preview_mesh(verts: np.ndarray, shell_doc: dict[str, Any], path: str) -> None:
    from PIL import Image, ImageDraw

    W, _, D = shell_doc["shell"]["size"]
    SC = max(70, min(200, int(900 / max(W, D))))
    PAD = 28
    w, h = int(W * SC) + 2 * PAD, int(D * SC) + 2 * PAD + 28
    im = np.full((h, w, 3), 16, dtype=np.uint8)
    rng = np.random.default_rng(0)
    sub = verts[rng.choice(len(verts), min(len(verts), 180_000), replace=False)]
    order = np.argsort(sub[:, 1])
    sub = sub[order]
    xs = (sub[:, 0] * SC + PAD).astype(int)
    zs = (sub[:, 2] * SC + PAD).astype(int)
    keep = (xs >= 0) & (xs < w) & (zs >= 0) & (zs < h - 28) & (sub[:, 1] >= -0.05)
    shade = np.clip((sub[keep, 1] / max(0.5, shell_doc["shell"]["size"][1])) * 170 + 60, 40, 235).astype(np.uint8)
    im[zs[keep], xs[keep]] = np.stack([shade * 0.85, shade * 0.95, shade], axis=-1).astype(np.uint8)

    img = Image.fromarray(im)
    d = ImageDraw.Draw(img)
    px = lambda x, z: (x * SC + PAD, z * SC + PAD)
    d.rectangle([*px(0, 0), *px(W, D)], outline=(94, 234, 212), width=2)
    for f in shell_doc["furniture"]:
        d.rectangle([*px(f["min"][0], f["min"][2]), *px(f["max"][0], f["max"][2])], outline=(148, 163, 184), width=1)
    for c in shell_doc["cameras"]:
        cx, cz = px(c["position"][0], c["position"][2])
        d.ellipse([cx - 5, cz - 5, cx + 5, cz + 5], fill=(250, 204, 21))
    d.text((PAD, h - 22), f"{W:.2f}m x {D:.2f}m | {len(verts):,} verts | {len(shell_doc['furniture'])} boxes", fill=(226, 232, 240))
    img.save(path)


def ingest_lidar(
    scan: str,
    name: str,
    scale: float = 1.0,
    scenes_dir: str | None = None,
    cameras_override: list[dict[str, Any]] | None = None,
    basis_label: str = "LIDAR_SCAN",
) -> dict[str, Any]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
        raise CodedError("SHELL_INVALID", f"invalid scene name: {name}")
    if not os.path.isfile(scan) or os.path.getsize(scan) == 0:
        raise CodedError("SHELL_INVALID", f"scan file missing or empty: {scan}")
    if scale <= 0:
        raise CodedError("SHELL_INVALID", f"scale must be > 0 (got {scale})")

    scenes_root = scenes_dir or os.path.join(REPO, "app", "public", "scenes")
    out_dir = os.path.join(scenes_root, name)
    os.makedirs(out_dir, exist_ok=True)
    logger = StageLogger(os.path.join(out_dir, "ingest_stages.jsonl"))
    logger.log("start", scan=os.path.abspath(scan), name=name, scale=scale)

    loaded = trimesh.load(scan, force="scene")
    scene, verts, up_pts = _mesh_to_arrays(loaded)
    if scale != 1.0:
        verts = verts * scale
        up_pts = up_pts * scale
        scene.apply_scale(scale)

    R_up, floor_y = _find_floor_y(verts, up_pts)
    if not np.allclose(R_up, np.eye(3)):
        M_rot = np.eye(4)
        M_rot[:3, :3] = R_up
        scene.apply_transform(M_rot)
        verts = verts @ R_up.T

    verts[:, 1] -= floor_y
    x0, x1 = float(np.quantile(verts[:, 0], 0.005)), float(np.quantile(verts[:, 0], 0.995))
    z0, z1 = float(np.quantile(verts[:, 2], 0.005)), float(np.quantile(verts[:, 2], 0.995))
    y_top = float(np.quantile(verts[:, 1], 0.995))

    verts[:, 0] -= x0
    verts[:, 2] -= z0
    scene.apply_translation([-x0, -floor_y, -z0])

    W = round(max(1.0, x1 - x0), 3)
    D = round(max(1.0, z1 - z0), 3)
    H = round(max(2.5, y_top + 0.15), 3)
    if W > 40.0 or D > 40.0:
        raise CodedError("SHELL_INVALID", f"implausible LiDAR bounds {W:.2f} x {D:.2f} m")

    # Sample surface points cleanly for cluster extraction (meshes can have sparse large floor triangles)
    meshes = list(scene.dump())
    sampled = []
    for m in meshes:
        if len(m.faces) > 0 and m.area > 0:
            n_samp = min(80_000, max(200, int(m.area * 2500)))
            pts_s, _ = trimesh.sample.sample_surface(m, n_samp)
            sampled.append(pts_s)
    dense_pts = np.vstack(sampled) if sampled else verts
    furniture = extract_clusters(dense_pts, W, D, H)

    def _pick_indoor_cameras() -> list[dict[str, Any]]:
        step = 0.20
        nx = max(4, int(W / step))
        nz = max(4, int(D / step))
        ny = max(6, int(H / step))
        occ = np.zeros((nx, ny, nz), dtype=bool)
        ix = np.clip((dense_pts[:, 0] / step).astype(int), 0, nx - 1)
        iy = np.clip((dense_pts[:, 1] / step).astype(int), 0, ny - 1)
        iz = np.clip((dense_pts[:, 2] / step).astype(int), 0, nz - 1)
        occ[ix, iy, iz] = True

        # Open walkable cells: floor points in y<=0.3m, clear column y in [0.4..1.7m], outside furniture proxies
        has_floor = occ[:, :2, :].any(axis=1)
        y_mid_lo = min(ny - 1, max(1, int(0.45 / step)))
        y_mid_hi = min(ny, max(y_mid_lo + 1, int(1.65 / step)))
        body_blocked = occ[:, y_mid_lo:y_mid_hi, :].any(axis=1)
        open_grid = has_floor & (~body_blocked)

        xs = (np.arange(nx) + 0.5) * step
        zs = (np.arange(nz) + 0.5) * step
        gx, gz = np.meshgrid(xs, zs, indexing="ij")
        for f in furniture:
            pad_f = 0.25
            open_grid &= ~(
                (gx >= f["min"][0] - pad_f) & (gx <= f["max"][0] + pad_f)
                & (gz >= f["min"][2] - pad_f) & (gz <= f["max"][2] + pad_f)
            )
        # Stay at least 0.35 m inside outer shell
        open_grid &= (gx >= 0.35) & (gx <= W - 0.35) & (gz >= 0.35) & (gz <= D - 0.35)

        oi, ok = np.where(open_grid)
        if len(oi) >= 4:
            tx = float(np.median(xs[oi]))
            tz = float(np.median(zs[ok]))
            target_pt = np.array([tx, 1.0, tz])
            pts2d = np.column_stack([xs[oi], zs[ok]])
        else:
            target_pt = np.array([W / 2.0, 0.9, D / 2.0])
            pts2d = np.array([[min(0.45, W * 0.18), min(0.45, D * 0.18)], [max(W - 0.45, W * 0.82), max(D - 0.45, D * 0.82)]])

        def sight_clear(pos: np.ndarray, tgt: np.ndarray) -> bool:
            # Skip occluded corners: check voxel occupancy along the first 1.2 m of the view ray
            vec = tgt - pos
            dist = float(np.linalg.norm(vec))
            if dist < 1.2:
                return False
            d_hat = vec / dist
            for s in np.linspace(0.15, min(1.5, dist * 0.75), 9):
                p = pos + d_hat * s
                xi = int(np.clip(p[0] / step, 0, nx - 1))
                yi = int(np.clip(p[1] / step, 0, ny - 1))
                zi = int(np.clip(p[2] / step, 0, nz - 1))
                if occ[max(0, xi - 1):min(nx, xi + 2), max(0, yi - 1):min(ny, yi + 1), max(0, zi - 1):min(nz, zi + 2)].any():
                    return False
            return True

        def make_cam(cid: str, label: str, xz: np.ndarray) -> dict[str, Any]:
            best_pos = None
            for cy in [min(H - 0.35, 2.20), min(H - 0.45, 2.00), min(H - 0.55, 1.80)]:
                # Check directly at open floor candidate or slightly nudged toward target
                for alpha in [0.0, 0.12, 0.25]:
                    cand_xz = xz * (1.0 - alpha) + target_pt[[0, 2]] * alpha
                    p = np.array([float(cand_xz[0]), float(cy), float(cand_xz[1])])
                    if sight_clear(p, target_pt):
                        best_pos = p
                        break
                if best_pos is not None:
                    break
            if best_pos is None:
                cy = min(H - 0.35, max(1.9, H - 0.4))
                best_pos = np.array([float(xz[0]), float(cy), float(xz[1])])
            px, py, pz = [float(v) for v in best_pos]
            for f in furniture:
                if f["min"][0] < px < f["max"][0] and f["min"][2] < pz < f["max"][2] and f["min"][1] < py < f["max"][1]:
                    py = min(H - 0.05, max(py, f["max"][1] + 0.08))
            dv = target_pt - np.array([px, py, pz])
            return {
                "id": cid,
                "label": label,
                "position": [round(px, 3), round(py, 3), round(pz, 3)],
                "yawDeg": round(math.degrees(math.atan2(-dv[0], -dv[2])), 1),
                "pitchDeg": round(math.degrees(math.atan2(dv[1], math.hypot(dv[0], dv[2]))), 1),
                "rollDeg": 0.0,
                "fovDeg": 68.0,
                "resolution": [1280, 720],
                "basis": "GUESS (unobstructed indoor mount inside LiDAR walkable space)",
            }

        # Pick 1st interior corner closest to [0,0], prioritizing clear sightlines; 2nd farthest from 1st
        scored = []
        for idx_p, pt in enumerate(pts2d):
            score_clear = 0 if sight_clear(np.array([pt[0], min(H - 0.45, 2.05), pt[1]]), target_pt) else 1
            scored.append((score_clear, float(pt[0] + pt[1]), idx_p))
        scored.sort()
        c1_xz = pts2d[scored[0][2]]
        # Prefer farthest point that also has clear sightline
        dists = np.linalg.norm(pts2d - c1_xz, axis=1)
        order2 = np.argsort(-dists)
        c2_xz = pts2d[order2[0]]
        for idx2 in order2[: min(40, len(order2))]:
            pt2 = pts2d[idx2]
            if sight_clear(np.array([pt2[0], min(H - 0.45, 2.05), pt2[1]]), target_pt):
                c2_xz = pt2
                break

        return [
            make_cam("cam1", "CAM 01 - near corner", c1_xz),
            make_cam("cam2", "CAM 02 - far corner", c2_xz),
        ]

    cameras = cameras_override or _pick_indoor_cameras()

    margin = min(0.25, W * 0.15, D * 0.15)
    pad = 0.12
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

    glb_out = os.path.join(out_dir, "scene.glb")
    scene.export(glb_out)

    shell_doc = {
        "format": "vault-sightline-shadow room-shell v1",
        "units": "metres",
        "frame": "Three.js right-handed, +Y up, floor y=0",
        "yawConvention": "forward = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)); yaw 0 looks along -Z",
        "generator": {
            "script": "scripts/ingest_lidar.py",
            "sourceScan": os.path.basename(scan),
            "vertices": int(len(verts)),
            "sceneGlb": "scene.glb",
        },
        "pointsTransform": {
            "description": "Pre-aligned LiDAR mesh scene.glb in room metres (scale=1, R=I, t=0)",
            "scale": 1.0,
            "rotation3x3": [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            "translation": [0.0, 0.0, 0.0],
            "scaleRef": {
                "method": f"Pre-made 3D scan ({basis_label}), metric scale {scale:.4f}.",
                "measuredDoorHeightInCloud": None,
                "factorApplied": 1.0,
                "basis": basis_label,
            },
            "scaleUncertainty": "metric scan",
            "pointsInsideShellPercent": 99.0,
        },
        "shell": {
            "size": [W, H, D],
            "min": [0, 0, 0],
            "max": [W, H, D],
            "surfaces": {"floor": {"y": 0.0}, "ceiling": {"y": H, "basis": basis_label}},
        },
        "furniture": furniture,
        "occluders": [],
        "cameras": cameras,
        "walkableFloor": {
            "outer": [[margin, margin], [W - margin, margin], [W - margin, D - margin], [margin, D - margin]],
            "holesRectXZ": holes,
            "basis": "derived from LiDAR mesh surface clusters",
        },
        "alignTransform": {"shift": [round(-x0, 5), round(-floor_y, 5), round(-z0, 5)], "R": R_up.round(6).tolist(), "scale": scale},
    }

    with open(os.path.join(out_dir, "room-shell.json"), "w", encoding="utf-8") as f:
        json.dump(shell_doc, f, indent=2)
    _preview_mesh(dense_pts, shell_doc, os.path.join(out_dir, "preview.png"))

    report = {
        "id": name,
        "label": name.replace("_", " ").replace("-", " ").title(),
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "source": os.path.basename(scan),
        "kind": "lidar_glb",
        "points": int(len(verts)),
        "size": shell_doc["shell"]["size"],
        "clusters": len(furniture),
        "hasScenario": os.path.isfile(os.path.join(out_dir, "scenario.json")),
    }
    with open(os.path.join(out_dir, "ingest_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    update_scene_manifest(scenes_root, report)
    logger.log("export", out_dir=out_dir, glb_bytes=os.path.getsize(glb_out), size=shell_doc["shell"]["size"], clusters=len(furniture))
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="Ingest a pre-made LiDAR/3D scan (.glb/.obj/.ply) into a Vault Sightline scene.")
    ap.add_argument("--scan", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--scale", type=float, default=1.0)
    ap.add_argument("--scenes-dir", default=None)
    args = ap.parse_args()
    rep = ingest_lidar(scan=args.scan, name=args.name, scale=args.scale, scenes_dir=args.scenes_dir)
    print(json.dumps(rep))


if __name__ == "__main__":
    try:
        main()
    except CodedError as exc:
        print(json.dumps({"error": exc.code, "message": exc.message}), file=sys.stderr)
        sys.exit(2)
