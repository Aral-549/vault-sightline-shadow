"""Shared geometry, alignment, binary point-cloud I/O, and structured stage logging for video ingest."""
from __future__ import annotations

import json
import math
import os
import time
from datetime import datetime, timezone
from typing import Any

import numpy as np

SEED = 0


class CodedError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message


class StageLogger:
    """Structured JSONL logger at every ingest pipeline stage boundary."""

    def __init__(self, jsonl_path: str):
        self.jsonl_path = jsonl_path
        self.t0 = time.time()
        os.makedirs(os.path.dirname(os.path.abspath(jsonl_path)), exist_ok=True)
        with open(self.jsonl_path, "w", encoding="utf-8") as f:
            f.write("")

    def log(self, stage: str, **fields: Any) -> dict[str, Any]:
        rec = {
            "stage": stage,
            "ts": datetime.now(timezone.utc).isoformat(),
            "elapsed_s": round(time.time() - self.t0, 2),
            **fields,
        }
        with open(self.jsonl_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec) + "\n")
        return rec


def rot_to_up(n: np.ndarray) -> np.ndarray:
    """Rodrigues rotation matrix mapping unit vector `n` to +Y [0, 1, 0]."""
    y = np.array([0.0, 1.0, 0.0], dtype=np.float64)
    v = np.cross(n, y)
    s = float(np.linalg.norm(v))
    c = float(n @ y)
    if s < 1e-12:
        return np.eye(3) if c > 0 else np.diag([1.0, -1.0, -1.0])
    K = np.array([[0.0, -v[2], v[1]], [v[2], 0.0, -v[0]], [-v[1], v[0], 0.0]])
    return np.eye(3) + K + K @ K * ((1.0 - c) / (s * s))


def ransac_floor(pts: np.ndarray, up_hint: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray, float]:
    """Find the lowest dominant floor plane via RANSAC + SVD least-squares refit (rejects elevated tables/beds)."""
    if len(pts) < 1000:
        raise CodedError("SHELL_INVALID", f"too few 3D points ({len(pts)}) for floor fit")
    hint = np.array([0.0, 1.0, 0.0]) if up_hint is None else up_hint / max(1e-9, float(np.linalg.norm(up_hint)))
    rng = np.random.default_rng(SEED)
    idx = rng.choice(len(pts), min(len(pts), 60000), replace=False)
    sample = pts[idx]
    proj_hint = sample @ hint
    low_q = float(np.quantile(proj_hint, 0.08))
    span_h = max(0.2, float(np.quantile(proj_hint, 0.95) - low_q))
    tol = 0.03 * max(0.5, span_h)

    best_score = -1.0
    best_plane: tuple[np.ndarray, float] | None = None
    for _ in range(900):
        tri = sample[rng.choice(len(sample), 3, replace=False)]
        n = np.cross(tri[1] - tri[0], tri[2] - tri[0])
        nn = float(np.linalg.norm(n))
        if nn < 1e-9:
            continue
        n = n / nn
        if float(n @ hint) < 0:
            n = -n
        if float(n @ hint) < 0.65:
            continue
        d = float(-n @ tri[0])
        signed = sample @ n + d
        below_frac = float((signed < -tol * 1.5).mean())
        if below_frac > 0.12:  # reject elevated surfaces like beds/desks that sit well above the real floor
            continue
        inliers = int((np.abs(signed) < tol).sum())
        score = inliers - 0.5 * below_frac * len(sample)
        if score > best_score:
            best_score = score
            best_plane = (n, d)

    if best_plane is None:
        raise CodedError("SHELL_INVALID", "no floor plane found by RANSAC")

    n, d = best_plane
    center = sample.mean(axis=0)
    inl_frac = 0.0
    for _ in range(3):
        inl = np.abs(pts @ n + d) < tol
        if inl.sum() < 50:
            break
        inl_pts = pts[inl]
        center = inl_pts.mean(axis=0)
        _, _, vt = np.linalg.svd(inl_pts - center, full_matrices=False)
        n = vt[2]
        if float(n @ hint) < 0:
            n = -n
        d = float(-n @ center)
        inl_frac = float(inl.mean())
    return n, center, inl_frac


def min_area_rect_yaw(pts_xz: np.ndarray) -> float:
    """Manhattan wall aligner: find yaw in [-45, 45) deg that concentrates X/Z wall density into sharp peaks."""
    if len(pts_xz) < 64:
        return 0.0
    rng = np.random.default_rng(SEED)
    sub = pts_xz[rng.choice(len(pts_xz), min(len(pts_xz), 15000), replace=False)]
    best_score = -1.0
    best_ang = 0.0
    for deg in np.linspace(-45.0, 44.5, 180):
        ang = math.radians(float(deg))
        c, s = math.cos(ang), math.sin(ang)
        rx = sub[:, 0] * c - sub[:, 1] * s
        rz = sub[:, 0] * s + sub[:, 1] * c
        hx, _ = np.histogram(rx, bins=80)
        hz, _ = np.histogram(rz, bins=80)
        score = float((hx * hx).sum() + (hz * hz).sum())
        if score > best_score:
            best_score = score
            best_ang = ang
    return best_ang


def _components(occ: np.ndarray) -> list[list[tuple[int, int]]]:
    seen = np.zeros_like(occ, dtype=bool)
    out: list[list[tuple[int, int]]] = []
    for i, j in zip(*np.nonzero(occ)):
        if seen[i, j]:
            continue
        stack = [(int(i), int(j))]
        seen[i, j] = True
        cells: list[tuple[int, int]] = []
        while stack:
            a, b = stack.pop()
            cells.append((a, b))
            for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                x, z = a + da, b + db
                if 0 <= x < occ.shape[0] and 0 <= z < occ.shape[1] and occ[x, z] and not seen[x, z]:
                    seen[x, z] = True
                    stack.append((x, z))
        out.append(cells)
    return out


def extract_clusters(Q: np.ndarray, W: float, D: float, H: float) -> list[dict[str, Any]]:
    """Decompose occupied grid cells (> 0.18 m) into tight non-bloated rectangular AABBs."""
    G = 0.15
    nx, nz = max(1, int(math.ceil(W / G))), max(1, int(math.ceil(D / G)))
    top = np.zeros((nx, nz))
    m = (Q[:, 1] > 0.18) & (Q[:, 1] < min(1.85, H - 0.12)) & (Q[:, 0] >= 0) & (Q[:, 0] < W) & (Q[:, 2] >= 0) & (Q[:, 2] < D)
    gi = (Q[m, 0] / G).astype(int)
    gk = (Q[m, 2] / G).astype(int)
    hs: dict[tuple[int, int], list[float]] = {}
    for a, b, yv in zip(gi, gk, Q[m, 1]):
        if 0 <= a < nx and 0 <= b < nz:
            hs.setdefault((int(a), int(b)), []).append(float(yv))
    occ = np.zeros((nx, nz), dtype=bool)
    for (a, b), vals in hs.items():
        if len(vals) >= 10:
            top[a, b] = float(np.quantile(vals, 0.85))
            occ[a, b] = True
    bx = min(2, nx // 6, nz // 6)
    if bx > 0:
        occ[:bx, :] = occ[-bx:, :] = False
        occ[:, :bx] = occ[:, -bx:] = False
    edge = np.zeros_like(occ)
    ex = min(2, nx // 4, nz // 4)
    if ex > 0:
        edge[:ex, :] = edge[-ex:, :] = True
        edge[:, :ex] = edge[:, -ex:] = True
        occ &= ~(edge & (top >= 0.9))

    # Row-run + greedy vertical merge so L-shaped walls stay thin instead of engulfing empty floor
    used = np.zeros_like(occ, dtype=bool)
    boxes = []
    for j in range(nz):
        i = 0
        while i < nx:
            if not occ[i, j] or used[i, j]:
                i += 1
                continue
            i1 = i
            while i1 < nx and occ[i1, j] and not used[i1, j]:
                i1 += 1
            j1 = j + 1
            while j1 < nz and np.all(occ[i:i1, j1] & ~used[i:i1, j1]):
                j1 += 1
            used[i:i1, j:j1] = True
            area_cells = (i1 - i) * (j1 - j)
            if area_cells >= 2:
                h = float(np.quantile(top[i:i1, j:j1][occ[i:i1, j:j1]], 0.85))
                if h >= 0.25:
                    boxes.append(
                        {
                            "min": [round(i * G, 3), 0.0, round(j * G, 3)],
                            "max": [round(min(W, i1 * G), 3), round(min(H - 0.05, h), 3), round(min(D, j1 * G), 3)],
                        }
                    )
            i = i1
    boxes.sort(key=lambda b: (b["min"][0], b["min"][2]))
    return [
        {
            "id": f"obj{i + 1}",
            "label": f"Object {i + 1} (scanned cluster)",
            "kind": "static",
            "basis": "SCAN_CLUSTER",
            "note": "Axis-aligned occlusion box from real scan cluster above 0.18 m.",
            **b,
        }
        for i, b in enumerate(boxes)
    ]


def write_points_bin(pts: np.ndarray, cols_u8: np.ndarray, path: str) -> None:
    """Write 16 bytes/point binary cloud (float32 xyz + uint8 rgb + 1-byte pad)."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    arr = np.zeros(len(pts), dtype=[("p", "<f4", 3), ("c", "u1", 3), ("pad", "u1")])
    arr["p"] = pts.astype("<f4")
    arr["c"] = cols_u8.astype(np.uint8)
    arr.tofile(path)


def update_scene_manifest(scenes_dir: str, entry: dict[str, Any]) -> list[dict[str, Any]]:
    for key in ("id", "label", "points"):
        if key not in entry:
            raise CodedError("SHELL_INVALID", f"manifest entry missing {key}")
    os.makedirs(scenes_dir, exist_ok=True)
    idx_path = os.path.join(scenes_dir, "index.json")
    cur: list[dict[str, Any]] = []
    if os.path.isfile(idx_path):
        try:
            cur = json.loads(open(idx_path, encoding="utf-8").read())
            if not isinstance(cur, list):
                cur = []
        except Exception:
            cur = []
    cur = [x for x in cur if x.get("id") != entry["id"]]
    cur.insert(0, entry)
    with open(idx_path, "w", encoding="utf-8") as f:
        json.dump(cur, f, indent=2)
    return cur
