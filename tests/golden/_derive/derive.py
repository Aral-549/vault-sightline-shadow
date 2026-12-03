"""Independent geometry derivation for the golden tests. No engine code. Python 3 standard library only.
Run: python tests/golden/_derive/derive.py
It re-derives contract numbers and produces the numbers the contracts do not give.
Its printed output is pasted into reports/golden-derivations.md.
"""
import math

EPS = 1e-9
d2r = math.radians


# ---------- camera ----------
def basis(yaw, pitch):
    y, p = d2r(yaw), d2r(pitch)
    f = (-math.sin(y) * math.cos(p), math.sin(p), -math.cos(y) * math.cos(p))
    r = (math.cos(y), 0.0, -math.sin(y))
    u = (math.sin(y) * math.sin(p), math.cos(p), math.cos(y) * math.sin(p))
    return f, r, u


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def project(cam, P):
    pos, yaw, pitch, vfov, W, H = cam
    f, r, u = basis(yaw, pitch)
    rel = sub(P, pos)
    d, xc, yc = dot(rel, f), dot(rel, r), dot(rel, u)
    foc = (H / 2) / math.tan(d2r(vfov) / 2)
    if d < 0.05 - EPS:
        return d, xc, yc, None, False
    uu = W / 2 + foc * xc / d
    vv = H / 2 - foc * yc / d
    t = math.tan(d2r(vfov) / 2)
    inf = abs(xc) <= d * (W / H) * t + EPS and abs(yc) <= d * t + EPS
    return d, xc, yc, (uu, vv), inf


# ---------- boxes and segment test ----------
def seg_box_enter(p0, p1, bmin, bmax):
    """Parameter t at which the segment p0->p1 enters the STRICT interior of the box, or None.
    Interior is shrunk by EPS on every side; a zero-length overlap does not count."""
    lo, hi = 0.0, 1.0
    for k in range(3):
        a, b = bmin[k] + EPS, bmax[k] - EPS
        dk = p1[k] - p0[k]
        if abs(dk) < 1e-15:
            if not (a < p0[k] < b):
                return None
        else:
            t1, t2 = (a - p0[k]) / dk, (b - p0[k]) / dk
            if t1 > t2:
                t1, t2 = t2, t1
            lo, hi = max(lo, t1), min(hi, t2)
            if lo >= hi - 1e-12:
                return None
    return lo


def to_local(P, pivot, rotdeg):
    r = d2r(rotdeg)
    rel = sub(P, pivot)
    # world = pivot + (lx cos + lz sin, ly, -lx sin + lz cos)  -> inverse is the transpose
    lx = rel[0] * math.cos(r) - rel[2] * math.sin(r)
    lz = rel[0] * math.sin(r) + rel[2] * math.cos(r)
    return (lx, rel[1], lz)


CAB = ("cab", (1.5, 0, 0.9), (2.5, 1.2, 1.1), None)
CAB2 = ("cab2", (2.5, 0, 0.9), (3.0, 1.2, 1.1), None)


def leaf(rot):
    return ("leaf", (0, 0, -0.03), (0.55, 2, 0), ((2, 0, 1.5), rot))


def strictly_inside(P, box):
    _, bmin, bmax, orient = box
    if orient:
        P = to_local(P, *orient)
    return all(bmin[k] + EPS < P[k] < bmax[k] - EPS for k in range(3))


def state(cam, P, boxes, shell=((0, 0, 0), (4, 2.5, 3)), max_range=20.0):
    if not all(shell[0][k] - EPS <= P[k] <= shell[1][k] + EPS for k in range(3)):
        return "OUTSIDE_SHELL", None
    ins = sorted(b[0] for b in boxes if strictly_inside(P, b))
    if ins:
        return "INSIDE", ins[0]
    d, xc, yc, px, inf = project(cam, P)
    dist = math.dist(cam[0], P)
    if (not inf) or dist > max_range + EPS:
        return "OUT_OF_FRAME", None
    hits = []
    for b in boxes:
        if b[3]:
            p0, p1 = to_local(cam[0], *b[3]), to_local(P, *b[3])
        else:
            p0, p1 = cam[0], P
        t = seg_box_enter(p0, p1, b[1], b[2])
        if t is not None:
            hits.append((t, b[0]))
    if hits:
        hits.sort()
        return "BLOCKED", hits[0][1]
    return "SEEN", None


A = ((2, 2, 0), 180, 0, 90, 1000, 1000)
B = ((2, 2, 3), 0, -45, 90, 1000, 1000)
E = ((2.5, 2, 0), 180, 0, 90, 1000, 1000)
D = ((0.2, 0.6, 1.0), -90, 0, 90, 1000, 1000)


def main():
    print("== CON-CAM (image 1280x720, vfov 60) ==")
    c = lambda pos, yaw, pitch: (pos, yaw, pitch, 60, 1280, 720)
    for n, cam, P in [
        (1, c((4, 2, 0), 0, -30), (4, 0, -3.4641016)),
        (2, c((4, 2, 0), 0, -30), (5, 0, -3.4641016)),
        (3, c((0, 1.5, 0), -90, 0), (5, 2.5, 1)),
        (4, c((0, 1.5, 0), -90, 0), (5, 1.5, -1)),
        (5, c((0, 1.5, 0), 90, 0), (-5, 1.5, 0)),
        (6, c((0, 1.5, 0), 180, 0), (0, 1.5, 5)),
        (7, c((0, 1.5, 0), 0, 30), (0, 4.0, -5)),
        (8, c((0, 1.5, 0), 90, 30), (-5, 4, -1)),
    ]:
        d, xc, yc, px, inf = project(cam, P)
        print(n, "d=%.4f xc=%.4f yc=%.4f" % (d, xc, yc), "pixel=(%.2f, %.2f)" % px, "in=", inf)
    print("focal px", (720 / 2) / math.tan(d2r(30)))
    print("forward case7", basis(0, 30)[0], "up", basis(0, 30)[2])
    print("forward case8", basis(90, 30))
    e = ((0, 0, 0), 0, 0, 90, 1000, 1000)
    for n, P in [(9, (2, 0, -2)), (10, (2.0000001, 0, -2)), (11, (0, 0, -0.05)), (12, (0, 0, -0.0499)), (13, (0, 0, 1))]:
        print(n, project(e, P)[4])

    print("\n== CON-VIS states (independent slab test) ==")
    for n, cam, P, boxes in [
        (1, A, (2, 1, 2), [CAB]), (2, A, (2, 1, 0), [CAB]), (3, A, (0, 1, 2), [CAB]), (4, A, (0, 1, 1.9), [CAB]),
        (5, A, (2, 0.5, 2), [CAB]), (6, A, (2, 1.15, 0.9), [CAB]), (7, A, (2, 1.0, 1.1), [CAB]),
        (8, A, (2, 0.6, 1.0), [CAB]), (9, A, (2, 1, 3.5), [CAB]), (10, B, (2, 0.5, 2), [CAB]),
        ("12-A", A, (2, 1, 0), [CAB]), ("12-B", B, (2, 1, 0), [CAB]),
        (13, A, (2.2, 1, 2.5), [leaf(0)]), (14, A, (1.98, 1, 2.5), [leaf(0)]),
        (15, A, (2.2, 1, 2.5), [leaf(90)]), (16, A, (1.98, 1, 2.5), [leaf(90)]),
        (17, A, (2.4, 1, 2), [leaf(45)]), (18, A, (1.6, 1, 2), [leaf(45)]),
        (19, E, (2.5, 0.5, 2), [CAB, CAB2]), (20, D, (3.5, 0.6, 1.0), [CAB, CAB2]),
        (21, A, (2, 0.4, 2.2), [CAB]),
    ]:
        print(n, state(cam, P, boxes))
    print("22", state(A, (2, 1, 2), [CAB], max_range=1.5), " 23", state(A, (2, 1, 2), [CAB], max_range=math.sqrt(5)))
    print("distance A->(2,1,2) =", math.dist(A[0], (2, 1, 2)))

    print("\n== CON-OBS geometry: subject S, camera A, cab ==")
    pts = {
        "head": (2, 1.6, 2), "torso": (2, 1.2, 2),
        "L(1.9,0.5,2)": (1.9, 0.5, 2), "R(2.1,0.5,2)": (2.1, 0.5, 2),
        "Lseen(1.9,1.0,2)": (1.9, 1.0, 2), "Rseen(2.1,1.0,2)": (2.1, 1.0, 2),
    }
    for k, P in pts.items():
        print(k, "A:", state(A, P, [CAB]), "B:", state(B, P, [CAB]))
    # case 15: right hand OUT_OF_FRAME for A, mean distance
    L, R = (1.9, 0.5, 2.0), (2.1, 0.5, 0.4)
    print("case15 right", state(A, R, [CAB]), "left", state(A, L, [CAB]))
    mean = tuple((a + b) / 2 for a, b in zip(L, R))
    print("case15 mean", mean, "dist %.4f" % math.dist(A[0], mean))
    L, R = (1.9, 0.6, 1.0), (2.1, 0.6, 1.0)
    mean = tuple((a + b) / 2 for a, b in zip(L, R))
    print("case16", state(A, L, [CAB]), state(A, R, [CAB]), "dist %.4f" % math.dist(A[0], mean))

    print("\n== CON-COV (shell 2x2.5x1, floor 0..2 x 0..1, screen x 1.0..1.1 h 1.5) ==")
    screen = ("screen", (1.0, 0, 0), (1.1, 1.5, 1.0), None)
    shell = ((0, 0, 0), (2, 2.5, 1))
    cams = {"A": ((0.5, 2, 0.5), 0, -90, 120, 1000, 1000), "B": ((1.5, 2, 0.5), 0, -90, 120, 1000, 1000)}
    xs = [0.125 + 0.25 * i for i in range(8)]
    zs = [0.125 + 0.25 * i for i in range(4)]
    for y in (0.05, 1.05):
        seen = {k: 0 for k in cams}
        both = 0
        for x in xs:
            for z in zs:
                s = {k: state(c, (x, y, z), [screen], shell=shell)[0] == "SEEN" for k, c in cams.items()}
                for k in cams:
                    seen[k] += s[k]
                both += s["A"] or s["B"]
        print("y=%.2f seen A=%d B=%d A|B=%d of 32" % (y, seen["A"], seen["B"], both))
    # NOTE: the segment test above uses the pitch -90 basis from the contract: forward (0,-1,0).

    print("\n== CON-COV small rooms: shell (0,0,0)-(1,2.5,1), floor 0..1 x 0..1, no cameras ==")
    def grid(x0, x1, z0, z1):
        gx, i = [], 0
        while x0 + 0.125 + 0.25 * i <= x1 + EPS:
            gx.append(x0 + 0.125 + 0.25 * i); i += 1
        gz, i = [], 0
        while z0 + 0.125 + 0.25 * i <= z1 + EPS:
            gz.append(z0 + 0.125 + 0.25 * i); i += 1
        return gx, gz
    for label, rect in [("1x1", (0, 1, 0, 1)), ("case12", (0, 1.1, 0, 0.6)), ("case13", (0, 0.2, 0, 1)), ("case14", (0, 0.1, 0, 1))]:
        gx, gz = grid(*rect)
        print(label, "x", gx, "z", gz, "points", len(gx) * len(gz))
    gx, gz = grid(0, 1, 0, 1)
    inside = lambda P, b: all(b[1][k] + EPS < P[k] < b[2][k] - EPS for k in range(3))
    for label, top in [("case6 box top 1.2", 1.2), ("case7 box top 1.0", 1.0)]:
        box = ("box", (0, 0, 0), (0.5, top, 0.5), None)
        for y in (0.05, 1.05):
            n = sum(inside((x, y, z), box) for x in gx for z in gz)
            print(label, "y", y, "excludedSolid", n, "total", 16 - n, "area", (16 - n) * 0.0625)
    h = (0, 0, 0.375, 0.375)
    print("case9 holes", sum(h[0] - EPS <= x <= h[2] + EPS and h[1] - EPS <= z <= h[3] + EPS for x in gx for z in gz))
    h = (0.4, 0.4, 0.6, 0.6)
    print("case10 holes", sum(h[0] - EPS <= x <= h[2] + EPS and h[1] - EPS <= z <= h[3] + EPS for x in gx for z in gz))
    print("case21 summarise(1,3): pct %.4f -> %s, blind %.4f -> %s, area %.4f -> %s" % (
        100 / 3, math.floor(100 / 3 * 10 + 0.5) / 10, 100 - 100 / 3, math.floor((100 - 100 / 3) * 10 + 0.5) / 10,
        2 * 0.0625, math.floor(2 * 0.0625 * 100 + 0.5) / 100))

    print("\n== CON-PEEL ==")
    pos, pivot = (4.0, 2.0, 0.0), (4.0, 2 - 4 * math.sin(d2r(30)), -4 * math.cos(d2r(30)))
    print("pivot", pivot)

    def peel_pose(a):
        rel = (pos[0] - pivot[0], pos[1] - pivot[1], pos[2] - pivot[2])
        ar = d2r(a)
        x = rel[0] * math.cos(ar) + rel[2] * math.sin(ar)
        z = -rel[0] * math.sin(ar) + rel[2] * math.cos(ar)
        return (pivot[0] + x, pos[1], pivot[2] + z), a
    e = lambda u: 1 - (1 - u) ** 3
    print("case2 a", 22 * e(0.5), "pose", peel_pose(22 * e(0.5)))
    print("case3 pose", peel_pose(22))
    print("case4 a", 22 * e(349 / 350))
    S, a0 = peel_pose(22 * e(0.5))
    w = e(150 / 300)
    L = pos
    print("case5 w", w, "yaw", a0 * (1 - w), "pos", tuple(S[i] + w * (L[i] - S[i]) for i in range(3)))
    S6, L6 = (0, 4, 4), (4, 2, 0)
    print("case6 pos at 150ms", tuple(S6[i] + w * (L6[i] - S6[i]) for i in range(3)))
    wrap = lambda a: (a + 180) % 360 - 180
    yaw = 350 + w * wrap(0 - 350)
    print("case20 yaw", yaw, "normalised", wrap(yaw))
    # case 17: PEELING Esc at elapsed 400 -> FREE end pose, RETURNING from end pose
    print("case17 startPose", peel_pose(22))
    # case 21 and pivot cases 22/23 angle between forward and pivot direction
    for lab, deg in [("22", 1.0), ("23", 1.1)]:
        v = (-4 * math.sin(d2r(deg)), 0, -4 * math.cos(d2r(deg)))
        print("pivot", lab, "angle off axis", math.degrees(math.acos(dot(v, (0, 0, -1)) / 4)))

    print("\n== CON-VIS pose ==")
    kf = [(0, 0), (4, 100), (12, 0)]
    def pose(tms, kf):
        t = tms / 1000
        if t <= kf[0][0]: return kf[0][1]
        if t >= kf[-1][0]: return kf[-1][1]
        for (t0, r0), (t1, r1) in zip(kf, kf[1:]):
            if t0 <= t <= t1:
                return r0 + (r1 - r0) * (t - t0) / (t1 - t0)
    print([(t, pose(t, kf)) for t in (-1000, 0, 2000, 2500, 4000, 8000, 12000, 13000)])
    print("case32", pose(2500, [(0, 0), (5, 90)]))

    print("\n== CON-RUN tiny scene, S hands y=1.0 / 0.5 ==")
    for y in (1.0, 0.5):
        print("y", y, [state(A, P, [CAB])[0] for P in [(2, 1.6, 2), (2, 1.2, 2), (1.9, y, 2), (2.1, y, 2)]])
    print("S2 d to A:", project(A, (2, 1.6, 0.04))[0], project(A, (2, 0, 0.04))[0], project(A, (1.9, 0.5, 0.04))[0])
    print("S2 states", [state(A, P, [CAB])[0] for P in [(2, 1.6, 0.04), (2, 1.2, 0.04), (1.9, 0.5, 0.04), (2.1, 0.5, 0.04)]])


main()
