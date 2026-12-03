"""Generate data/scenario/scenario.json (two synthetic subjects, 10 Hz, 30 s).

Run: python data/scenario/make_scenario.py
Reads ../scene/room-shell.json (read-only) for scaleRef, door, wardrobe pivot and the walkable polygon.
Does NOT compute camera visibility. The README lists intended events only.
"""
import json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SHELL = json.load(open(os.path.join(HERE, "..", "scene", "room-shell.json")))
HZ, DUR = 10, 30.0
WD = next(o for o in SHELL["occluders"] if o["id"] == "wardrobe_door")
PIVOT = WD["pivot"]
HANDLE_ALONG = 0.35  # m along the leaf from the hinge

# ---- wardrobe door keyframes (linear between keys) ----
DOOR = [(0.0, 0.0), (5.6, 0.0), (6.8, 45.0), (7.9, 100.0), (12.6, 100.0), (14.4, 0.0), (30.0, 0.0)]


def lerp(a, b, u): return a + (b - a) * u
def smooth(u): u = max(0.0, min(1.0, u)); return u * u * (3 - 2 * u)


def door_deg(t):
    for (t0, a0), (t1, a1) in zip(DOOR, DOOR[1:]):
        if t0 <= t <= t1:
            return lerp(a0, a1, (t - t0) / (t1 - t0))
    return DOOR[-1][1]


def handle(t):
    a = math.radians(door_deg(t))
    return [PIVOT[0] + HANDLE_ALONG * math.cos(a), 1.05, PIVOT[2] - 0.03 - HANDLE_ALONG * math.sin(a)]


# ---- body paths: (t, x, z) waypoints, piecewise linear then smoothed ----
PATH_A = [(0.0, 1.50, 0.30), (1.0, 1.50, 0.40), (3.0, 1.50, 1.20), (4.4, 1.15, 2.05), (5.0, 1.15, 2.40),
          (14.4, 1.15, 2.40), (15.2, 1.15, 2.20), (16.5, 1.40, 1.50), (18.0, 1.50, 0.80), (19.0, 1.50, 0.30)]
PATH_B = [(20.0, 1.55, 0.30), (21.2, 1.85, 0.38), (22.2, 2.15, 0.40), (23.0, 2.36, 0.40), (23.7, 2.15, 0.40),
          (25.2, 1.75, 0.42), (26.7, 1.55, 0.85), (28.0, 1.55, 0.50), (29.5, 1.50, 0.30)]


def path_fn(wp):
    def f(t):
        if t <= wp[0][0]: return wp[0][1], wp[0][2]
        for (t0, x0, z0), (t1, x1, z1) in zip(wp, wp[1:]):
            if t <= t1:
                u = (t - t0) / (t1 - t0)
                return lerp(x0, x1, u), lerp(z0, z1, u)
        return wp[-1][1], wp[-1][2]
    return f


def smoothed(wp, win=0.8, step=0.01):
    raw = path_fn(wp)
    n = int(round(win / step / 2))
    def f(t):
        xs = zs = 0.0
        for i in range(-n, n + 1):
            x, z = raw(t + i * step)
            xs += x; zs += z
        return xs / (2 * n + 1), zs / (2 * n + 1)
    return f


# ---- hands: keyframes of 'idle' | 'handle' | [x,y,z] ----
HANDS = {
    "A": {
        "L": [(0, "idle"), (7.4, "idle"), (8.2, [1.30, 1.15, 2.78]), (11.2, [1.28, 1.20, 2.80]), (12.0, "idle"), (30, "idle")],
        "R": [(0, "idle"), (4.4, "idle"), (5.4, "handle"), (6.8, "handle"), (7.4, [0.85, 1.10, 2.45]),
              (8.2, [1.00, 1.20, 2.80]), (9.6, [0.95, 1.30, 2.82]), (11.2, [1.05, 1.15, 2.78]),
              (12.6, "handle"), (14.4, "handle"), (16.0, "idle"), (30, "idle")],
    },
    "B": {"L": [(0, "idle"), (30, "idle")], "R": [(0, "idle"), (30, "idle")]},
}


def main():
    subjects = []
    for sid, label, wp in (("A", "Subject A", PATH_A), ("B", "Subject B", PATH_B)):
        pos = smoothed(wp)
        t0, t1 = wp[0][0], wp[-1][0]
        n = int(round((t1 - t0) * HZ))
        frames, head, prev = [], None, None
        for i in range(n + 1):
            t = round(t0 + i / HZ, 2)
            x, z = pos(t)
            xa, za = pos(t - 0.05); xb, zb = pos(t + 0.05)
            vx, vz = (xb - xa) / 0.1, (zb - za) / 0.1
            tgt = None
            if math.hypot(vx, vz) > 0.15:
                tgt = math.degrees(math.atan2(-vx, -vz))  # yaw convention of the scene
            if head is None:
                head = tgt if tgt is not None else 0.0
            elif tgt is not None:
                d = (tgt - head + 180) % 360 - 180
                head += max(-12.0, min(12.0, d))  # <=120 deg/s at 10 Hz; stays continuous (unwrapped)
            yaw = math.radians(head)
            fwd = (-math.sin(yaw), -math.cos(yaw)); rgt = (math.cos(yaw), -math.sin(yaw))
            ph = 2 * math.pi * 0.9 * t
            walking = math.hypot(vx, vz) > 0.15

            def idle(side):
                s = 1 if side == "R" else -1
                sw = (0.08 * math.sin(ph) * s) if walking else 0.0
                return [x + fwd[0] * sw + rgt[0] * 0.22 * s, 0.90, z + fwd[1] * sw + rgt[1] * 0.22 * s]

            def hand(side):
                ks = HANDS[sid][side]
                for (ta, ma), (tb, mb) in zip(ks, ks[1:]):
                    if ta <= t <= tb:
                        ev = lambda m: idle(side) if m == "idle" else handle(t) if m == "handle" else m
                        u = smooth((t - ta) / (tb - ta)) if ma != mb or ma not in ("idle", "handle") else 0.0
                        pa, pb = ev(ma), ev(mb)
                        return [round(lerp(pa[k], pb[k], u), 3) for k in range(3)]
                return idle(side)

            hy = head + (8 * math.sin(2 * math.pi * 0.2 * t + (0 if sid == "A" else 2)) if sid == "B" else 0)
            if sid == "A":
                hy = head + 6 * math.sin(2 * math.pi * 0.25 * t) * (1 if t < 5 or t > 15 else 0.2)
                pitch = -20.0 if 5.0 <= t <= 12.5 else -5.0
            else:
                pitch = -5.0 + 3 * math.sin(2 * math.pi * 0.3 * t)
            frames.append({"t": t, "floorPos": [round(x, 3), 0.0, round(z, 3)], "headingDeg": round(head, 1),
                           "headYawDeg": round(hy, 1), "headPitchDeg": round(pitch, 1),
                           "handsWorld": [hand("L"), hand("R")]})
        subjects.append({"id": "subject_" + sid.lower(), "label": label, "color": "#64748B", "frames": frames})

    scn = {
        "format": "vault-sightline-shadow scenario v1",
        "units": "metres, seconds, degrees (yaw convention as room-shell.json; headingDeg and headYawDeg are unwrapped, read mod 360)",
        "durationSec": DUR, "hz": HZ,
        "scaleRef": SHELL["pointsTransform"]["scaleRef"],
        "handsOrder": ["left", "right"],
        "note": "Synthetic. Visibility and sourceCameras are NOT included; a tester computes them from geometry.",
        "occluders": [{"id": "wardrobe_door", "label": WD["label"], "pivot": PIVOT, "interpolation": "linear",
                       "keyframes": [{"t": t, "rotYDeg": a, "pos": PIVOT} for t, a in DOOR]}],
        "subjects": subjects,
    }
    json.dump(scn, open(os.path.join(HERE, "scenario.json"), "w"), indent=1)
    return scn


def walkable(x, z):
    o = SHELL["walkableFloor"]["outer"]
    if not (o[0][0] <= x <= o[1][0] and o[0][1] <= z <= o[2][1]): return False
    return not any(a < x < c and b < z < d for a, b, c, d in SHELL["walkableFloor"]["holesRectXZ"])


def check(scn):
    ok = True
    for s in scn["subjects"]:
        fr = s["frames"]
        bad = [f for f in fr if not walkable(f["floorPos"][0], f["floorPos"][2])]
        vmax = max(math.dist((a["floorPos"][0], a["floorPos"][2]), (b["floorPos"][0], b["floorPos"][2])) / (b["t"] - a["t"])
                   for a, b in zip(fr, fr[1:]))
        hmax = max(math.dist(h1, h2) / 0.1 for a, b in zip(fr, fr[1:])
                   for h1, h2 in zip(a["handsWorld"], b["handsWorld"]))
        hd = max(abs(b["headingDeg"] - a["headingDeg"]) for a, b in zip(fr, fr[1:]))
        print(f'{s["label"]}: frames={len(fr)} t={fr[0]["t"]}..{fr[-1]["t"]} outside_walkable={len(bad)} '
              f'max_speed={vmax:.2f} m/s max_hand_speed={hmax:.2f} m/s max_heading_step={hd:.1f} deg')
        if bad or vmax > 1.4: ok = False
    print("WALKABLE CHECK:", "PASS" if ok else "FAIL")
    return ok


if __name__ == "__main__":
    sys.exit(0 if check(main()) else 1)
