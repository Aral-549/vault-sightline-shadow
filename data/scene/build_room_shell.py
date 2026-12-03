"""Builds room-shell.json and preview.png from room-scan/points.bin (read only).
Run from anywhere:  python data/scene/build_room_shell.py
Every number marked GUESS in the JSON is a judgement from a 10 cm height map of the cloud, not a measurement."""
import json, math, os, numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
a = np.fromfile(os.path.join(ROOT, 'room-scan', 'points.bin'),
                dtype=[('p', '<f4', 3), ('c', 'u1', 3), ('pad', 'u1')])
P0, COL = a['p'].astype(float), a['c']

# ---- 1. similarity transform: scene = s * R * p + t  (s=1, R=I, floor lifted to y=0, room corner to origin)
S = 1.0
T = np.array([0.62, 0.03, 1.62])
P = S * P0 + T
ROOM = dict(x=2.67, z=3.17, h=2.7)          # shell size in scene metres

def box(id_, label, lo_pts, hi_pts, kind, note, **kw):
    lo = (np.array(lo_pts) * S + T).round(3).tolist(); hi = (np.array(hi_pts) * S + T).round(3).tolist()
    d = dict(id=id_, label=label, kind=kind, min=lo, max=hi, basis='GUESS', note=note); d.update(kw); return d

furniture = [
    box('bed_a', 'Bed (left wall)', [-0.45, 0.0, -1.4], [0.25, 0.45, 0.9], 'static',
        'Top height from cloud (~0.3-0.5 m). Footprint partly unseen.'),
    box('bed_b', 'Second bed (red plaid)', [1.35, 0.0, -0.85], [1.95, 0.25, 0.5], 'static',
        'Only thinly scanned; extent is a rough guess.'),
    box('wardrobe', 'Wardrobe body', [-0.3, 0.0, 1.05], [0.85, 2.0, 1.5], 'static',
        'Cloud is cut at ~1.4 m, so the 2.0 m height is assumed. Footprint from the back-wall strip.'),
    box('desk', 'Desk', [0.9, 0.0, 1.05], [1.9, 0.75, 1.5], 'static',
        'Top 0.75 m is a typical-desk assumption; footprint from the cloud.'),
    box('chair', 'Chair (seat + back)', [0.9, 0.0, 0.65], [1.25, 0.9, 1.0], 'static',
        'One box covering seat and back; occludes like a 0.9 m block.'),
]
# movable occluder: wardrobe door leaf, hinge on the wardrobe front, swings into the room (0..100 deg)
hinge = (np.array([-0.3, 0.0, 1.05]) * S + T).round(3)
door_leaf = dict(
    id='wardrobe_door', label='Wardrobe door (movable)', kind='movable', basis='GUESS',
    note='Leaf width 0.55 m, 2.0 m tall, 3 cm thick. Local box is in the pivot frame (x along the closed leaf, z = thickness). '
         'Positive rotYDeg turns the leaf from +x towards -z, i.e. into the room.',
    pivot=hinge.tolist(), localMin=[0.0, 0.0, -0.03], localMax=[0.55, 2.0, 0.0],
    keyframes=[dict(t=0.0, rotYDeg=0.0, pos=hinge.tolist()),
               dict(t=4.0, rotYDeg=100.0, pos=hinge.tolist()),
               dict(t=12.0, rotYDeg=0.0, pos=hinge.tolist())],
    keyframesNote='Placeholder timeline; replace t values with the real clip times.')

door = dict(wall='z0', x0=1.1, x1=2.0, height=2.0, basis='GUESS',
            note='Door opening in the z=0 wall. Position and 0.9 x 2.0 m size are assumed: the scan stops at ~1.4 m, so the frame top was never seen.')

# ---- 4. cameras (spec.md camera-poses.json fields; fovDeg is VERTICAL)
def aim(pos, tgt):
    d = np.array(tgt) - np.array(pos)
    yaw = math.degrees(math.atan2(-d[0], -d[2]))                 # forward = (-sin yaw, ., -cos yaw)
    pitch = math.degrees(math.atan2(d[1], math.hypot(d[0], d[2])))
    return round(yaw, 1), round(pitch, 1)
cams = []
for cid, label, pos, tgt in [('cam1', 'CAM 01 - door corner', (0.12, 2.6, 0.12), (1.3, 0.0, 0.6)),
                             ('cam2', 'CAM 02 - far corner', (ROOM['x'] - 0.12, 2.6, ROOM['z'] - 0.12), (0.8, 0.0, 2.0))]:
    y, p = aim(pos, tgt)
    cams.append(dict(id=cid, label=label, position=list(pos), yawDeg=y, pitchDeg=p, rollDeg=0.0, fovDeg=50.0,
                     resolution=[1280, 720], basis='GUESS (mount positions chosen, not measured)'))

# ---- geometry helpers (all in scene frame)
def aabbs(door_deg=0.0):
    out = [(np.array(f['min']), np.array(f['max'])) for f in furniture]
    th = math.radians(door_deg)
    ex, ez = np.array([math.cos(th), 0, -math.sin(th)]), np.array([math.sin(th), 0, math.cos(th)])
    # leaf as small boxes along its length (approximation of a rotated slab)
    for u in np.linspace(0.0, 0.55, 12):
        c = hinge + ex * u
        out.append((c + np.array([-0.03, 0, -0.03]), c + np.array([0.03, 2.0, 0.03])))
    return out

def seg_hits(o, q, bx):
    d = q - o; t0, t1 = 0.0, 1.0
    for i in range(3):
        if abs(d[i]) < 1e-9:
            if o[i] < bx[0][i] or o[i] > bx[1][i]: return False
        else:
            ta, tb = (bx[0][i] - o[i]) / d[i], (bx[1][i] - o[i]) / d[i]
            t0, t1 = max(t0, min(ta, tb)), min(t1, max(ta, tb))
            if t0 > t1: return False
    return True

def in_frustum(c, q):
    yaw, pit = math.radians(c['yawDeg']), math.radians(c['pitchDeg'])
    f = np.array([-math.sin(yaw) * math.cos(pit), math.sin(pit), -math.cos(yaw) * math.cos(pit)])
    r = np.array([math.cos(yaw), 0, -math.sin(yaw)]); u = np.cross(r, f)
    v = q - np.array(c['position']); z = v @ f
    if z <= 0: return False
    tv = math.tan(math.radians(c['fovDeg'] / 2)); th = tv * 16 / 9
    return abs(v @ r) / z <= th and abs(v @ u) / z <= tv

def sees(c, q, bxs):
    o = np.array(c['position'])
    return in_frustum(c, q) and not any(seg_hits(o, q, b) for b in bxs)

# ---- 5. walkable polygon: room minus 0.25 m wall margin, minus furniture footprints grown by 0.2 m
# shortcut: stored as a rectangle plus rectangular holes (not one merged polygon); upgrade if paths need real nav-mesh.
M, G = 0.25, 0.2
holes = [[round(f['min'][0] - G, 3), round(f['min'][2] - G, 3), round(f['max'][0] + G, 3), round(f['max'][2] + G, 3)]
         for f in furniture if f['max'][1] > 0.2]
walk = dict(outer=[[M, M], [ROOM['x'] - M, M], [ROOM['x'] - M, ROOM['z'] - M], [M, ROOM['z'] - M]],
            holesRectXZ=holes, holesNote='each hole = [xmin, zmin, xmax, zmax]; wardrobe door swing area is NOT removed (it moves)',
            basis='derived from the guessed proxies')

def walkable(x, z):
    if not (M <= x <= ROOM['x'] - M and M <= z <= ROOM['z'] - M): return False
    return not any(h[0] <= x <= h[2] and h[1] <= z <= h[3] for h in holes)

# ---- coverage numbers
def coverage(door_deg, y):
    bxs = aabbs(door_deg); tot = seen = blind = 0; pocket = []
    for x in np.arange(M, ROOM['x'] - M, 0.05):
        for z in np.arange(M, ROOM['z'] - M, 0.05):
            if not walkable(x, z): continue
            tot += 1
            n = sum(sees(c, np.array([x, y, z]), bxs) for c in cams)
            if n: seen += 1
            else: blind += 1; pocket.append((x, z))
    return tot, seen, pocket
cov = {}
for deg in (0.0, 100.0):
    for y, nm in ((0.05, 'feet'), (1.05, 'hands')):
        tot, seen, pocket = coverage(deg, y)
        cov[f'door{int(deg)}deg_{nm}'] = dict(walkableCells=tot, seenByAny=round(seen / tot, 3), blindCells=len(pocket))
        if deg == 100.0 and nm == 'hands': pk100 = pocket
        if deg == 0.0 and nm == 'hands': pk0 = pocket

# ---- % of points inside the shell
inside = ((P[:, 0] >= 0) & (P[:, 0] <= ROOM['x']) & (P[:, 2] >= 0) & (P[:, 2] <= ROOM['z']) &
          (P[:, 1] >= 0) & (P[:, 1] <= ROOM['h']))
inside_floor_tol = ((P[:, 0] >= 0) & (P[:, 0] <= ROOM['x']) & (P[:, 2] >= 0) & (P[:, 2] <= ROOM['z']) & (P[:, 1] >= -0.05) & (P[:, 1] <= ROOM['h']))
pct = round(100 * inside.mean(), 1); pct_tol = round(100 * inside_floor_tol.mean(), 1)

doc = dict(
    format='vault-sightline-shadow room-shell v1',
    units='metres', frame='Three.js right-handed, +Y up, floor y=0; x right, z toward viewer in a top-down view with z drawn downward',
    yawConvention='forward = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)); yaw 0 looks along -Z, positive yaw turns counter-clockwise seen from +Y (same as three.js rotation.y); pitch negative looks down',
    pointsTransform=dict(
        description='scene = scale * R * p_points + translation   (p_points = x,y,z floats from room-scan/points.bin)',
        scale=S, rotation3x3=[[1, 0, 0], [0, 1, 0], [0, 0, 1]], translation=T.tolist(),
        scaleRef=dict(method='NOT measured. Door frame top is above the scan (cloud stops at ~1.4 m), so the 2.0 m door rule could not be applied. '
                            'Kept the scan own guess: phone held 1.5 m above floor. Floor plane at points y = -0.03 lifted to 0. '
                            'Cross-check: bed top 0.3-0.5 m, desk-chair 0.9 m, both plausible.',
                      measuredDoorHeightInCloud=None, factorApplied=1.0, basis='GUESS'),
        scaleUncertainty='+/-20%',
        floorPlaneYInPointsFrame=-0.03,
        pointsInsideShellPercent=pct, pointsInsideShellPercentFloorTol5cm=pct_tol),
    shell=dict(
        note='Raycast against this, not against points. Axis-aligned box room; floor y=0, ceiling at h. Wall planes fitted from point density: left wall x=-0.62 (points frame), back wall z=1.55, door wall z=-1.62; right wall x=2.05 is the weakest (thin points).',
        size=[ROOM['x'], ROOM['h'], ROOM['z']], min=[0, 0, 0], max=[ROOM['x'], ROOM['h'], ROOM['z']],
        surfaces=dict(floor=dict(y=0.0), ceiling=dict(y=ROOM['h'], basis='GUESS (never scanned)'),
                      wallXmin=dict(x=0.0), wallXmax=dict(x=ROOM['x'], basis='weak'), wallZmin=dict(z=0.0, opening='door'), wallZmax=dict(z=ROOM['z'])),
        doorOpening=door),
    furniture=furniture, occluders=[door_leaf], cameras=cams, walkableFloor=walk,
    coverageCheck=dict(note='floor cells 5 cm, ray vs proxy boxes; "hands" = y 1.05 m, "feet" = y 0.05 m',
                       results=cov),
    guessed=['scale (+/-20%)', 'ceiling height 2.7', 'door position/size', 'all furniture footprints and heights above ~0.5 m',
             'right wall x position', 'camera mounts', 'wardrobe door size and keyframe times'])
with open(os.path.join(HERE, 'room-shell.json'), 'w') as f: json.dump(doc, f, indent=1)

# ---- preview.png (top-down, x right, z down)
SC = 200; PAD = 40; W = int(ROOM['x'] * SC) + 2 * PAD; H = int(ROOM['z'] * SC) + 2 * PAD + 60
im = np.full((H, W, 3), 20, np.uint8)
o = np.argsort(P[:, 1]); xs = (P[o, 0] * SC + PAD).astype(int); zs = (P[o, 2] * SC + PAD).astype(int)
k = (xs >= 0) & (xs < W) & (zs >= 0) & (zs < H - 60) & (P[o, 1] < 2.7)
im[zs[k], xs[k]] = COL[o][k]
img = Image.fromarray(im).convert('RGBA'); ov = Image.new('RGBA', img.size, (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
px = lambda x, z: (x * SC + PAD, z * SC + PAD)
for c in cams:      # cones: horizontal half angle
    pos = c['position']; th = math.atan(math.tan(math.radians(c['fovDeg'] / 2)) * 16 / 9)
    # horizontal footprint of the view direction at floor
    yaw = math.radians(c['yawDeg']); R = 4.0
    pts = [px(pos[0], pos[2])]
    for s in np.linspace(-th, th, 20):
        ang = yaw + s * 0.6   # shortcut: cone drawn with pitch-reduced width, indicative only
        pts.append(px(pos[0] - R * math.sin(ang), pos[2] - R * math.cos(ang)))
    d.polygon(pts, fill=(255, 220, 0, 38), outline=(255, 220, 0, 160))
    d.ellipse([px(pos[0], pos[2])[0] - 6, px(pos[0], pos[2])[1] - 6, px(pos[0], pos[2])[0] + 6, px(pos[0], pos[2])[1] + 6], fill=(255, 220, 0, 255))
    d.text((px(pos[0], pos[2])[0] + 8, px(pos[0], pos[2])[1] + 4), c['id'], fill=(255, 255, 0, 255))
for (x, z) in pk100: d.rectangle([*px(x - .025, z - .025), *px(x + .025, z + .025)], fill=(220, 0, 60, 120))
d.rectangle([*px(0, 0), *px(ROOM['x'], ROOM['z'])], outline=(80, 200, 255, 255), width=3)
dd = door; d.line([*px(dd['x0'], 0), *px(dd['x1'], 0)], fill=(20, 20, 20, 255), width=5)
for f in furniture:
    d.rectangle([*px(f['min'][0], f['min'][2]), *px(f['max'][0], f['max'][2])], outline=(60, 255, 120, 255), width=2)
    d.text((px(f['min'][0], f['min'][2])[0] + 3, px(f['min'][0], f['min'][2])[1] + 2), f['id'], fill=(60, 255, 120, 255))
ex = np.array([math.cos(math.radians(100)), 0, -math.sin(math.radians(100))])
d.line([*px(hinge[0], hinge[2]), *px(hinge[0] + 0.55, hinge[2])], fill=(255, 140, 0, 255), width=3)
d.line([*px(hinge[0], hinge[2]), *px(hinge[0] + 0.55 * ex[0], hinge[2] + 0.55 * ex[2])], fill=(255, 140, 0, 255), width=3)
d.polygon([px(*p) for p in walk['outer']], outline=(255, 255, 255, 120))
for h in holes: d.rectangle([*px(h[0], h[1]), *px(h[2], h[3])], outline=(255, 255, 255, 90))
d.text((PAD, H - 55), 'top-down, x right, z down, 1 m = 200 px. points=scan, cyan=shell, green=proxies, orange=wardrobe door 0/100 deg,', fill=(255, 255, 255, 255))
d.text((PAD, H - 40), 'yellow=camera cones (indicative), red=blind cells at 1.05 m with door open, white=walkable limit', fill=(255, 255, 255, 255))
d.text((PAD, H - 25), f'points inside shell: {pct}%   door wall (black bar) at top', fill=(255, 255, 255, 255))
Image.alpha_composite(img, ov).convert('RGB').save(os.path.join(HERE, 'preview.png'))
print('inside %', pct, pct_tol); print(json.dumps(cov, indent=1)); print(cams); print(len(pk0), len(pk100))
