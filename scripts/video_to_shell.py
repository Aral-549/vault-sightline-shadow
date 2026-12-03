"""video_to_shell.py: video -> CANDIDATE room shell (CPU only, no network, no new pip package).

  python scripts/video_to_shell.py --video video/6091370112382673520.mp4 --out data/scene/generated/room-shell.json --theme vault

Steps: (1) ffmpeg frames, blur filter, 40-60 kept (quality check, optional --median image); frames are deleted at the end.
(2) geometry from the EXISTING point cloud room-scan/points.bin (built from that same video by the scan pipeline);
this script does not rebuild the cloud. (3) numpy RANSAC floor, quantile walls, height-map furniture boxes.
Everything it writes is basis GUESS. It never writes data/scene/room-shell.json.
Errors carry engine contract codes (SHELL_INVALID, CAMERA_INVALID, PROXY_INVALID); it never writes an empty room.
shortcut: wall yaw is not aligned (scan axes are used as is), upgrade when a scan is rotated against its walls.
"""
import argparse, glob, json, math, os, shutil, subprocess, sys, time
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
SEED = 0
CEIL = 2.7
OLD_T = np.array([0.62, 0.03, 1.62])   # build_room_shell.py similarity transform (scale 1, R = I); used to carry its cameras/door


class CodedError(Exception):
    def __init__(self, code, msg):
        super().__init__(f'{code}: {msg}'); self.code = code


def free_gb():
    import ctypes
    class MS(ctypes.Structure):
        _fields_ = [('l', ctypes.c_ulong), ('ml', ctypes.c_ulong), ('tp', ctypes.c_ulonglong), ('ap', ctypes.c_ulonglong),
                    ('tv', ctypes.c_ulonglong), ('av', ctypes.c_ulonglong), ('ev', ctypes.c_ulonglong), ('ae', ctypes.c_ulonglong), ('x', ctypes.c_ulonglong)]
    m = MS(); m.l = ctypes.sizeof(MS); ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)); return m.ap / 2**30


def wait_memory(need=2.5):
    for _ in range(60):
        if os.name != 'nt' or free_gb() >= need: return
        time.sleep(10)
    raise CodedError('SHELL_INVALID', f'free memory stayed under {need} GB for 10 min; not started')


# ---------------- 1. frames ----------------
def frames_step(video, median):
    import cv2
    wait_memory()
    fdir = os.path.join(ROOT, 'room-scan', 'work', 'vts-frames')
    shutil.rmtree(fdir, ignore_errors=True); os.makedirs(fdir)
    info = dict(extracted=0, sharp=0, kept=0, warnings=[])
    try:
        subprocess.run(['ffmpeg', '-v', 'error', '-i', video, '-vf', 'fps=2,scale=1280:-1', '-q:v', '2',
                        os.path.join(fdir, 'f_%04d.jpg')], check=True)
        files = sorted(glob.glob(os.path.join(fdir, 'f_*.jpg')))
        info['extracted'] = len(files)
        sharp = [f for f in files if cv2.Laplacian(cv2.imread(f, cv2.IMREAD_GRAYSCALE), cv2.CV_64F).var() >= 40]
        info['sharp'] = len(sharp)
        keep = [sharp[i] for i in np.unique(np.linspace(0, len(sharp) - 1, min(60, len(sharp))).round().astype(int))] if sharp else []
        info['kept'] = len(keep)
        if len(keep) < 40:
            info['warnings'].append(f'only {len(keep)} sharp frames (wanted 40-60). Geometry comes from the existing cloud, so it is not affected.')
        med = None
        if median and keep:
            med = np.median(np.stack([cv2.resize(cv2.imread(f), (640, 360)) for f in keep]), axis=0).astype(np.uint8)
        return info, med
    finally:
        shutil.rmtree(fdir, ignore_errors=True)


# ---------------- 2/3. geometry ----------------
def load_points(path):
    if not os.path.isfile(path): raise CodedError('SHELL_INVALID', f'point cloud missing: {path}')
    a = np.fromfile(path, dtype=[('p', '<f4', 3), ('c', 'u1', 3), ('pad', 'u1')])
    if len(a) < 10000: raise CodedError('SHELL_INVALID', f'too few points: {len(a)}')
    return a['p'].astype(np.float64), a['c']


def ransac_floor(P):
    rng = np.random.default_rng(SEED)
    S = P[rng.choice(len(P), min(len(P), 60000), replace=False)]
    low = np.quantile(S[:, 1], 0.10)
    best, bn = -1, None
    for _ in range(400):
        tri = S[rng.choice(len(S), 3, replace=False)]
        n = np.cross(tri[1] - tri[0], tri[2] - tri[0]); nn = np.linalg.norm(n)
        if nn < 1e-9: continue
        n /= nn
        if n[1] < 0: n = -n
        if n[1] < 0.985: continue                    # floor normal within ~10 deg of +Y (scan is already Y-up)
        d = -n @ tri[0]
        if (-d - n[0] * S[:, 0].mean() - n[2] * S[:, 2].mean()) / n[1] > low + 0.15: continue   # floor sits among the lowest points
        k = int((np.abs(S @ n + d) < 0.03).sum())
        if k > best: best, bn = k, (n, d)
    if bn is None or best < 0.05 * len(S): raise CodedError('SHELL_INVALID', 'no floor plane found by RANSAC')
    n, d = bn
    for _ in range(3):   # refit on inliers (least squares)
        inl = np.abs(P @ n + d) < 0.03
        c = P[inl].mean(0); u, s, vt = np.linalg.svd(P[inl] - c, full_matrices=False); n = vt[2]
        if n[1] < 0: n = -n
        d = -n @ c
    return n, c, float(inl.mean())


def rot_to_up(n):
    y = np.array([0.0, 1.0, 0.0]); v = np.cross(n, y); s = np.linalg.norm(v); c = n @ y
    if s < 1e-12: return np.eye(3)
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K * ((1 - c) / s ** 2)


def components(occ):
    seen = np.zeros_like(occ, bool); out = []
    for i, j in zip(*np.nonzero(occ)):
        if seen[i, j]: continue
        st = [(i, j)]; seen[i, j] = True; cells = []
        while st:
            a, b = st.pop(); cells.append((a, b))
            for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                x, z = a + da, b + db
                if 0 <= x < occ.shape[0] and 0 <= z < occ.shape[1] and occ[x, z] and not seen[x, z]:
                    seen[x, z] = True; st.append((x, z))
        out.append(cells)
    return out


def iou_xz(a_min, a_max, b_min, b_max):
    ix = max(0, min(a_max[0], b_max[0]) - max(a_min[0], b_min[0])); iz = max(0, min(a_max[2], b_max[2]) - max(a_min[2], b_min[2]))
    inter = ix * iz
    ua = (a_max[0] - a_min[0]) * (a_max[2] - a_min[2]) + (b_max[0] - b_min[0]) * (b_max[2] - b_min[2]) - inter
    return inter / ua if ua > 0 else 0.0


def build(P, COL, cur, theme, frames_info):
    n, c, floor_frac = ransac_floor(P)
    R = rot_to_up(n)
    Q = P @ R.T
    fy = float(np.median(Q[np.abs((P - c) @ n) < 0.03, 1]))
    Q[:, 1] -= fy
    t = np.array([0.0, -fy, 0.0])
    wall = Q[Q[:, 1] > 0.10]
    x0, x1 = np.quantile(wall[:, 0], [0.02, 0.98]); z0, z1 = np.quantile(wall[:, 2], [0.02, 0.98])
    t += np.array([-x0, 0, -z0]); Q[:, 0] -= x0; Q[:, 2] -= z0
    W, D = float(x1 - x0), float(z1 - z0)
    if W < 1.0 or D < 1.0 or W > 12 or D > 12: raise CodedError('SHELL_INVALID', f'implausible room {W:.2f} x {D:.2f} m')
    ytop = float(np.quantile(Q[:, 1], 0.98))
    if ytop > CEIL: raise CodedError('SHELL_INVALID', f'points reach {ytop:.2f} m, above the {CEIL} m ceiling guess')
    ceiling_assumed = ytop < CEIL - 0.3
    W, D = round(W, 3), round(D, 3)

    # furniture: 10 cm height map above 0.15 m, 4-connected clusters -> AABBs
    G, BAND = 0.10, 0.15
    nx, nz = int(math.ceil(W / G)), int(math.ceil(D / G))
    top = np.zeros((nx, nz)); cnt = np.zeros((nx, nz), int)
    m = (Q[:, 1] > 0.15) & (Q[:, 0] >= 0) & (Q[:, 0] < W) & (Q[:, 2] >= 0) & (Q[:, 2] < D)
    gi = (Q[m, 0] / G).astype(int); gk = (Q[m, 2] / G).astype(int)
    hs = {}
    for a, b, h in zip(gi, gk, Q[m, 1]): hs.setdefault((a, b), []).append(h)
    occ = np.zeros((nx, nz), bool)
    for (a, b), v in hs.items():
        if len(v) >= 8:
            top[a, b] = np.quantile(v, 0.9); occ[a, b] = True
    bx = 2
    occ[:bx, :] = occ[-bx:, :] = False; occ[:, :bx] = occ[:, -bx:] = False   # wall strips are not furniture
    # tall cells (>= 0.8 m) within 0.3 m of a wall are wall points of the scan.
    # shortcut: a tall wall-side object (the wardrobe) is lost this way; the cloud stops at ~1.4 m so it cannot be told from wall.
    edge = np.zeros_like(occ); edge[:3, :] = edge[-3:, :] = True; edge[:, :3] = edge[:, -3:] = True
    occ &= ~(edge & (top >= 0.8))
    boxes = []
    for cells in components(occ):
        if len(cells) < 4: continue                                    # under 0.04 m2
        xs = [a for a, _ in cells]; zs = [b for _, b in cells]
        h = float(np.quantile([top[a, b] for a, b in cells], 0.9))
        if h < 0.2: continue
        boxes.append(dict(min=[round(min(xs) * G, 3), 0.0, round(min(zs) * G, 3)],
                          max=[round((max(xs) + 1) * G, 3), round(h, 3), round((max(zs) + 1) * G, 3)]))
    boxes.sort(key=lambda b: (b['min'][0], b['min'][2]))
    if not boxes: raise CodedError('PROXY_INVALID', 'no furniture cluster found; refusing to write an empty room as if it were a result')
    furniture = [dict(id=f'obj{i + 1}', label=f'Object {i + 1} (unclassified cluster)', kind='static', basis='GUESS',
                      note='Axis-aligned box around a height-map cluster above 0.15 m. Height is the 90th percentile of the cloud; not a measured object.',
                      **b) for i, b in enumerate(boxes)]

    to_new = lambda s_old: (np.array(s_old) - OLD_T) @ R.T + t       # old shell frame -> new shell frame (old R = I)
    notes = []
    # occluders: copy the old wardrobe door only if the old wardrobe footprint matches a new box
    occluders = []
    ow = next((f for f in cur['furniture'] if f['id'] == 'wardrobe'), None)
    od = next((o for o in cur['occluders'] if o['id'] == 'wardrobe_door'), None)
    if ow and od:
        a_min, a_max = to_new(ow['min']), to_new(ow['max'])
        match = max(furniture, key=lambda f: iou_xz(a_min, a_max, f['min'], f['max']))
        iou = iou_xz(a_min, a_max, match['min'], match['max'])
        if iou >= 0.5:
            o = json.loads(json.dumps(od)); piv = to_new(od['pivot']).round(3).tolist()
            o['pivot'] = piv
            for k in o['keyframes']: k['pos'] = piv
            o['note'] += f' Copied from data/scene/room-shell.json; matched {match["id"]} (footprint IoU {iou:.2f}).'
            occluders.append(o)
        else:
            notes.append(f'occluders left empty: no new box matches the old wardrobe footprint (best IoU {iou:.2f} < 0.5).')
    else:
        notes.append('occluders left empty: current room-shell.json has no wardrobe + wardrobe_door pair.')
    if not occluders and not any('occluders' in x for x in notes): notes.append('occluders left empty.')

    cams = []
    old_W, old_D = cur['shell']['size'][0], cur['shell']['size'][2]
    for cam in cur['cameras']:
        p = to_new(cam['position'])
        cc = json.loads(json.dumps(cam))
        if 0 < p[0] < W and 0 < p[2] < D and 0 < p[1] < CEIL:
            cc['position'] = p.round(3).tolist(); cams.append(cc)
            continue
        # outside the new room: re-mount at the same relative corner, same inset and height, aimed at the same relative floor spot
        o = cam['position']
        q = [min(max(o[0] / old_W * W, 0.12), W - 0.12), o[1], min(max(o[2] / old_D * D, 0.12), D - 0.12)]
        tgt = [W / 2, 0.0, D / 2]
        dv = np.array(tgt) - np.array(q)
        cc['position'] = [round(v, 3) for v in q]
        cc['yawDeg'] = round(math.degrees(math.atan2(-dv[0], -dv[2])), 1)
        cc['pitchDeg'] = round(math.degrees(math.atan2(dv[1], math.hypot(dv[0], dv[2]))), 1)
        cc['basis'] = 'GUESS (re-mounted: the current-shell mount lies outside the new room)'
        cams.append(cc)
        notes.append(f"camera {cam['id']}: current mount {p.round(2).tolist()} lies outside the new room {W} x {D} m; re-mounted at the same relative corner {cc['position']}, aimed at the room centre floor.")
    if not cams: raise CodedError('CAMERA_INVALID', 'no camera could be placed')

    M, GR = 0.25, 0.2
    holes = [[round(f['min'][0] - GR, 3), round(f['min'][2] - GR, 3), round(f['max'][0] + GR, 3), round(f['max'][2] + GR, 3)]
             for f in furniture if f['max'][1] > 0.2]
    inside = float(((Q[:, 0] >= 0) & (Q[:, 0] <= W) & (Q[:, 2] >= 0) & (Q[:, 2] <= D) & (Q[:, 1] >= 0) & (Q[:, 1] <= CEIL)).mean())
    guessed = ['scale (+/-20%)', f'ceiling height {CEIL}' + (' (no ceiling points)' if ceiling_assumed else ''),
               'wall positions (2%/98% quantiles of a thin cloud)', 'all furniture footprints and heights', 'camera mounts (carried from the current shell)']
    doc = dict(
        format='vault-sightline-shadow room-shell v1',
        units='metres', frame='Three.js right-handed, +Y up, floor y=0',
        yawConvention='forward = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)); yaw 0 looks along -Z (contracts/camera-conventions.md)',
        generator=dict(script='scripts/video_to_shell.py', theme=theme, seed=SEED, engine='cpu', status='CANDIDATE, not reviewed',
                       frames=frames_info, floorInlierFraction=round(floor_frac, 3), notes=notes),
        pointsTransform=dict(
            description='scene = scale * R * p_points + translation   (p_points from room-scan/points.bin)',
            scale=1.0, rotation3x3=R.round(6).tolist(), translation=t.round(4).tolist(),
            scaleRef=dict(method='NOT measured. Scale kept from the scan (phone held about 1.5 m above floor).',
                          measuredDoorHeightInCloud=None, factorApplied=1.0, basis='GUESS'),
            scaleUncertainty='+/-20%', pointsInsideShellPercent=round(100 * inside, 1)),
        shell=dict(note='Axis-aligned box room fitted from the cloud. Raycast against this, not against points.',
                   size=[W, CEIL, D], min=[0, 0, 0], max=[W, CEIL, D],
                   surfaces=dict(floor=dict(y=0.0), ceiling=dict(y=CEIL, basis='GUESS (never scanned)'),
                                 wallXmin=dict(x=0.0), wallXmax=dict(x=W), wallZmin=dict(z=0.0), wallZmax=dict(z=D))),
        furniture=furniture, occluders=occluders, cameras=cams,
        walkableFloor=dict(outer=[[M, M], [W - M, M], [W - M, D - M], [M, D - M]], holesRectXZ=holes,
                           holesNote='each hole = [xmin, zmin, xmax, zmax]', basis='derived from the guessed proxies'),
        guessed=guessed)
    return doc, Q, COL


def preview(doc, Q, COL, path):
    from PIL import Image, ImageDraw
    W, D = doc['shell']['size'][0], doc['shell']['size'][2]
    SC, PAD = 200, 30
    w, h = int(W * SC) + 2 * PAD, int(D * SC) + 2 * PAD + 30
    im = np.full((h, w, 3), 20, np.uint8)
    o = np.argsort(Q[:, 1]); xs = (Q[o, 0] * SC + PAD).astype(int); zs = (Q[o, 2] * SC + PAD).astype(int)
    k = (xs >= 0) & (xs < w) & (zs >= 0) & (zs < h - 30) & (Q[o, 1] < CEIL)
    im[zs[k], xs[k]] = COL[o][k]
    img = Image.fromarray(im); d = ImageDraw.Draw(img)
    px = lambda x, z: (x * SC + PAD, z * SC + PAD)
    d.rectangle([*px(0, 0), *px(W, D)], outline=(80, 200, 255), width=3)
    for f in doc['furniture']:
        d.rectangle([*px(f['min'][0], f['min'][2]), *px(f['max'][0], f['max'][2])], outline=(60, 255, 120), width=2)
        d.text((px(f['min'][0], f['min'][2])[0] + 3, px(f['min'][0], f['min'][2])[1] + 2), f['id'], fill=(60, 255, 120))
    for c in doc['cameras']:
        x, z = px(c['position'][0], c['position'][2]); d.ellipse([x - 6, z - 6, x + 6, z + 6], fill=(255, 220, 0)); d.text((x + 8, z), c['id'], fill=(255, 255, 0))
    d.text((PAD, h - 25), f'CANDIDATE, all GUESS. top-down, 1 m = {SC} px. cyan=shell green=boxes yellow=cameras', fill=(255, 255, 255))
    img.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--video', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--theme', default='vault'); ap.add_argument('--median', action='store_true')
    ap.add_argument('--points', default=os.path.join(ROOT, 'room-scan', 'points.bin'))
    ap.add_argument('--engine', default='cpu', choices=['cpu'])
    a = ap.parse_args()
    out = os.path.abspath(a.out); gen = os.path.join(ROOT, 'data', 'scene', 'generated')
    if os.path.dirname(out) != os.path.abspath(gen): raise CodedError('SHELL_INVALID', f'--out must be inside {gen}')
    video = os.path.abspath(a.video)
    if not os.path.isfile(video) or os.path.getsize(video) == 0: raise CodedError('SHELL_INVALID', f'video missing or empty: {video}')
    t0 = time.time()
    cur = json.load(open(os.path.join(ROOT, 'data', 'scene', 'room-shell.json')))
    info, med = frames_step(video, a.median)
    P, COL = load_points(a.points)
    doc, Q, COL = build(P, COL, cur, a.theme, info)
    os.makedirs(gen, exist_ok=True)
    with open(out, 'w') as f: json.dump(doc, f, indent=1)
    preview(doc, Q, COL, os.path.join(gen, 'preview.png'))
    if med is not None:
        import cv2; cv2.imwrite(os.path.join(gen, 'median.png'), med)
    with open(os.path.join(gen, 'README.md'), 'w') as f:
        f.write('Candidate room shell made by `scripts/video_to_shell.py` (all GUESS, scale +/-20%, not reviewed); the committed `../room-shell.json` is untouched.\n')
    print(f'ok {out} room {doc["shell"]["size"]} boxes {len(doc["furniture"])} cams {[c["id"] for c in doc["cameras"]]} '
          f'occluders {len(doc["occluders"])} frames {info} notes {doc["generator"]["notes"]} {time.time() - t0:.1f}s')


if __name__ == '__main__':
    try: main()
    except CodedError as e:
        print(f'ERROR {e}', file=sys.stderr); sys.exit(2)
