// Tests contracts/visibility.md (CON-VIS). Frozen: add cases, never edit or delete one.
// Cross-checked by tests/golden/_derive/derive.py (independent slab test), see reports/golden-derivations.md.
import { describe, expect, test } from "vitest";
import {
  CAB, CAB2, E, camA, camB, camD, camE, cam, expectCode, expectNoThrow, leaf, room, type V3,
} from "./_api";

const state = (camera: any, point: V3, ...proxies: unknown[]) => E.pointState(room(...proxies), camera, point);

describe("CON-VIS room cases", () => {
  test("CON-VIS #1", () => {
    expect(state(camA(), [2, 1, 2], CAB).state).toBe("SEEN");
  });
  test("CON-VIS #2", () => {
    expect(state(camA(), [2, 1, 0], CAB).state).toBe("OUT_OF_FRAME");
  });
  test("CON-VIS #3 exactly on the frame edge counts as in", () => {
    expect(state(camA(), [0, 1, 2], CAB).state).toBe("SEEN");
  });
  test("CON-VIS #4", () => {
    expect(state(camA(), [0, 1, 1.9], CAB).state).toBe("OUT_OF_FRAME");
  });
  test("CON-VIS #5", () => {
    const r = state(camA(), [2, 0.5, 2], CAB);
    expect(r.state).toBe("BLOCKED");
    expect(r.blockerId).toBe("cab");
  });
  test("CON-VIS #6 point on the front face is seen", () => {
    expect(state(camA(), [2, 1.15, 0.9], CAB).state).toBe("SEEN");
  });
  test("CON-VIS #7", () => {
    const r = state(camA(), [2, 1.0, 1.1], CAB);
    expect(r.state).toBe("BLOCKED");
    expect(r.blockerId).toBe("cab");
  });
  test("CON-VIS #8 INSIDE is tested before the frame test", () => {
    const r = state(camA(), [2, 0.6, 1.0], CAB);
    expect(r.state).toBe("INSIDE");
    expect(r.blockerId).toBe("cab");
  });
  test("CON-VIS #9", () => {
    expect(state(camA(), [2, 1, 3.5], CAB).state).toBe("OUTSIDE_SHELL");
  });
  test("CON-VIS #10", () => {
    expect(state(camB(), [2, 0.5, 2], CAB).state).toBe("SEEN");
  });
  test("CON-VIS #11 seenBy A and B", () => {
    expect(E.seenBy(room(CAB), [camA(), camB()], [2, 0.5, 2])).toEqual(["B"]);
  });
  test("CON-VIS #12 seenBy A and B", () => {
    expect(E.seenBy(room(CAB), [camA(), camB()], [2, 1, 0])).toEqual(["B"]);
  });
});

describe("CON-VIS oriented proxy", () => {
  const cases: Array<[number, number, V3, string, string | null]> = [
    [13, 0, [2.2, 1, 2.5], "BLOCKED", "leaf"],
    [14, 0, [1.98, 1, 2.5], "SEEN", null],
    [15, 90, [2.2, 1, 2.5], "SEEN", null],
    [16, 90, [1.98, 1, 2.5], "BLOCKED", "leaf"],
    [17, 45, [2.4, 1, 2], "BLOCKED", "leaf"],
    [18, 45, [1.6, 1, 2], "SEEN", null],
  ];
  for (const [n, rot, point, expected, blocker] of cases) {
    test(`CON-VIS #${n}`, () => {
      const r = state(camA(), point, CAB, leaf(rot));
      expect(r.state).toBe(expected);
      if (blocker) expect(r.blockerId).toBe(blocker);
    });
  }
});

describe("CON-VIS shared faces and grazing", () => {
  test("CON-VIS #19 segment in the shared face plane", () => {
    expect(state(camE(), [2.5, 0.5, 2], CAB, CAB2).state).toBe("SEEN");
  });
  test("CON-VIS #20 first box entered is the blocker", () => {
    const r = state(camD(), [3.5, 0.6, 1.0], CAB, CAB2);
    expect(r.state).toBe("BLOCKED");
    expect(r.blockerId).toBe("cab");
  });
  test("CON-VIS #21 touching an edge does not block", () => {
    expect(state(camA(), [2, 0.4, 2.2], CAB).state).toBe("SEEN");
  });
});

describe("CON-VIS range", () => {
  test("CON-VIS #22 maxRange 1.5", () => {
    expect(state({ ...camA(), maxRange: 1.5 }, [2, 1, 2], CAB).state).toBe("OUT_OF_FRAME");
  });
  test("CON-VIS #23 maxRange sqrt(5) is inclusive", () => {
    expect(state({ ...camA(), maxRange: Math.sqrt(5) }, [2, 1, 2], CAB).state).toBe("SEEN");
  });
});

describe("CON-VIS occluder pose and join", () => {
  const shellOcc = (keyframes: unknown[] = [{ t: 0, rotYDeg: 0, pos: [2, 0, 1.5] }, { t: 4, rotYDeg: 100, pos: [2, 0, 1.5] }]) => ({
    id: "leaf", localMin: [0, 0, -0.03], localMax: [0.55, 2, 0], pivot: [2, 0, 1.5], keyframes,
  });
  const scOcc = (keyframes: Array<[number, number]>, extra: Record<string, unknown> = {}) => ({
    id: "leaf", pivot: [2, 0, 1.5], interpolation: "linear",
    keyframes: keyframes.map(([t, rotYDeg]) => ({ t, rotYDeg, pos: [2, 0, 1.5] })), ...extra,
  });
  const base = scOcc([[0, 0], [4, 100], [12, 0]]);
  const poseCases: Array<[number, number, number]> = [
    [24, -1000, 0], [25, 0, 0], [26, 2000, 50], [27, 2500, 62.5],
    [28, 4000, 100], [29, 8000, 50], [30, 12000, 0], [31, 13000, 0],
  ];
  for (const [n, tMs, rot] of poseCases) {
    test(`CON-VIS #${n}`, () => {
      expect(Math.abs(E.occluderPose(shellOcc(), base, tMs).rotYDeg - rot)).toBeLessThanOrEqual(1e-9);
    });
  }
  test("CON-VIS #32 scenario keyframes win over the shell's", () => {
    const shell = shellOcc([{ t: 0, rotYDeg: 0, pos: [2, 0, 1.5] }, { t: 4, rotYDeg: 100, pos: [2, 0, 1.5] }]);
    expect(Math.abs(E.occluderPose(shell, scOcc([[0, 0], [5, 90]]), 2500).rotYDeg - 45)).toBeLessThanOrEqual(1e-9);
  });
  test("CON-VIS #33 no scenario occluder: held at rotYDeg 0, pivot from the shell", () => {
    const p = E.occluderPose(shellOcc(), undefined, 3000);
    expect(p.rotYDeg).toBe(0);
    expect(Array.from(p.pos ?? p.pivot)).toEqual([2, 0, 1.5]);
  });
  test("CON-VIS #34 scenario id with no shell occluder", () => {
    expectCode(() => E.buildProxies([shellOcc()], [{ ...base, id: "ghost" }], 0), "OCCLUDER_INVALID");
  });
  test("CON-VIS #35 interpolation step", () => {
    expectCode(() => E.buildProxies([shellOcc()], [{ ...base, interpolation: "step" }], 0), "OCCLUDER_INVALID");
  });
  test("CON-VIS #36 keyframes not strictly increasing", () => {
    expectCode(() => E.buildProxies([shellOcc()], [scOcc([[0, 0], [5, 90], [5, 90]])], 0), "OCCLUDER_INVALID");
  });
  test("CON-VIS #37 empty keyframes", () => {
    expectCode(() => E.buildProxies([shellOcc()], [scOcc([])], 0), "OCCLUDER_INVALID");
  });
});

describe("CON-VIS error cases", () => {
  test("CON-VIS #38 duplicate camera id", () => {
    expectCode(() => E.seenBy(room(CAB), [camA(), camA()], [2, 1, 2]), "CAMERA_DUPLICATE_ID");
  });
  test("CON-VIS #39 proxy with zero size", () => {
    expectCode(() => state(camA(), [2, 1, 2], { id: "bad", min: [1, 0, 1], max: [1, 1, 2] }), "PROXY_INVALID");
  });
  test("CON-VIS #40 oriented proxy with zero height", () => {
    const bad = { id: "bad", pivot: [1, 0, 1], rotYDeg: 0, localMin: [0, 0, 0], localMax: [0.5, 0, 0] };
    expectCode(() => state(camA(), [2, 1, 2], bad), "PROXY_INVALID");
  });
  test("CON-VIS #41 NaN point", () => {
    expectCode(() => state(camA(), [NaN, 1, 1], CAB), "POINT_INVALID");
  });
  test("CON-VIS #42 camera outside the shell", () => {
    expectCode(() => state(cam("X", [2, 3, 0], 180, 0, 90, 1000, 1000), [2, 1, 2], CAB), "CAMERA_OUTSIDE_SHELL");
  });
  test("CON-VIS #43 camera strictly inside a proxy", () => {
    expectCode(() => state(cam("X", [2, 0.5, 1.0], 180, 0, 90, 1000, 1000), [2, 1, 2], CAB), "CAMERA_INSIDE_OCCLUDER");
  });
  test("CON-VIS #44 camera on a proxy face is allowed", () => {
    expectNoThrow(() => state(cam("X", [2, 0.5, 0.9], 180, 0, 90, 1000, 1000), [2, 1, 2], CAB));
  });
  test("CON-VIS #45 shape error before placement error", () => {
    expectCode(() => state(cam("X", [2, 3, 0], 180, 0, 90, 1000, 1000, { rollDeg: 5 }), [2, 1, 2], CAB), "ROLL_UNSUPPORTED");
  });
  test("CON-VIS #46 point shape error before placement error", () => {
    expectCode(() => state(cam("X", [2, 3, 0], 180, 0, 90, 1000, 1000), [NaN, 1, 1], CAB), "POINT_INVALID");
  });
  test("CON-VIS #47 no cameras", () => {
    expect(E.seenBy(room(CAB), [], [2, 1, 2])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Cases added in fix 3 (contracts/visibility.md, "Cases added in fix 3"). Added in the "golden fix-3" pass.
// Numbers from the contract and reports/derive-fix-3.py.
// ---------------------------------------------------------------------------
describe("CON-VIS fix 3: strict interior for rays", () => {
  test("CON-VIS #48 a segment 5e-10 inside the face only touches it: SEEN", () => {
    const c = cam("A", [2.5 - 5e-10, 2, 0], 180, 0, 90, 1000, 1000);
    const r = state(c, [2.5 - 4e-10, 0.5, 2], CAB, CAB2);
    expect(r.state).toBe("SEEN");
    expect(r.blockerId ?? null).toBeNull();
  });
  test("CON-VIS #49 a segment 5e-9 inside is blocked by cab", () => {
    const c = cam("A", [2.5 - 5e-9, 2, 0], 180, 0, 90, 1000, 1000);
    const r = state(c, [2.5 - 4e-9, 0.5, 2], CAB, CAB2);
    expect(r.state).toBe("BLOCKED");
    expect(r.blockerId).toBe("cab");
  });
});

describe("CON-VIS fix 3: occluder and proxy shape", () => {
  const shellLeaf = () => ({
    id: "leaf", localMin: [0, 0, -0.03], localMax: [0.55, 2, 0], pivot: [2, 0, 1.5],
    keyframes: [{ t: 0, rotYDeg: 0, pos: [2, 0, 1.5] }],
  });
  const scLeaf = (keyframes: unknown[] = [{ t: 0, rotYDeg: 0, pos: [2, 0, 1.5] }, { t: 4, rotYDeg: 100, pos: [3, 0, 1.5] }]) => ({
    id: "leaf", pivot: [2, 0, 1.5], interpolation: "linear", keyframes,
  });
  test("CON-VIS #50 shell occluder without pivot", () => {
    const { pivot, ...noPivot } = shellLeaf();
    expectCode(() => E.buildProxies([noPivot], [], 0), "OCCLUDER_INVALID");
  });
  test("CON-VIS #51 fixed proxy and occluder with the same id", () => {
    // buildProxies takes occluders only, so the clash is shown through pointState with both forms in one proxy list.
    const fixed = { id: "wardrobe_door", min: [1, 0, 1], max: [1.5, 1, 1.5] };
    const oriented = { id: "wardrobe_door", pivot: [2, 0, 1.5], rotYDeg: 0, localMin: [0, 0, -0.03], localMax: [0.55, 2, 0] };
    expectCode(() => state(camA(), [2, 1, 2], fixed, oriented), "PROXY_INVALID");
  });
  test("CON-VIS #52 pose time NaN or Infinity", () => {
    expectCode(() => E.occluderPose(shellLeaf(), undefined, NaN), "OCCLUDER_INVALID");
    expectCode(() => E.occluderPose(shellLeaf(), undefined, Infinity), "OCCLUDER_INVALID");
  });
  test("CON-VIS #53 proxy with both box forms", () => {
    const both = { id: "both", min: [1, 0, 1], max: [2, 1, 2], pivot: [2, 0, 1.5], rotYDeg: 0, localMin: [0, 0, -0.03], localMax: [0.55, 2, 0] };
    expectCode(() => state(camA(), [2, 1, 2], both), "PROXY_INVALID");
  });
  test("CON-VIS #54 pose time not an integer", () => {
    expectCode(() => E.occluderPose(shellLeaf(), undefined, 1000.5), "OCCLUDER_INVALID");
  });
  test("CON-VIS #59 pos is interpolated like rotYDeg", () => {
    const a = E.occluderPose(shellLeaf(), scLeaf(), 1000);
    expect(Math.abs(a.rotYDeg - 25)).toBeLessThanOrEqual(1e-9);
    [2.25, 0, 1.5].forEach((v, i) => expect(Math.abs(a.pos[i] - v)).toBeLessThanOrEqual(1e-9));
    const b = E.occluderPose(shellLeaf(), scLeaf(), 5000);
    expect(Math.abs(b.rotYDeg - 100)).toBeLessThanOrEqual(1e-9);
    [3, 0, 1.5].forEach((v, i) => expect(Math.abs(b.pos[i] - v)).toBeLessThanOrEqual(1e-9));
  });
});

describe("CON-VIS fix 3: statements that had no test", () => {
  const longRoom = { shell: { min: [0, 0, 0] as V3, max: [30, 3, 3] as V3 }, proxies: [] as unknown[] };
  const camL = () => cam("L", [0.5, 1.5, 1.5], -90, 0, 60, 1280, 720);
  test("CON-VIS #55 default maxRange 20 is inclusive", () => {
    expect(E.pointState(longRoom, camL(), [20.5, 1.5, 1.5]).state).toBe("SEEN");
  });
  test("CON-VIS #56 distance 20.1 is out of range", () => {
    expect(E.pointState(longRoom, camL(), [20.6, 1.5, 1.5]).state).toBe("OUT_OF_FRAME");
  });
  test("CON-VIS #57 seenBy is in code-point order, not list order", () => {
    const c2 = { ...camA(), id: "cam2" };
    const c10 = { ...camA(), id: "cam10" };
    expect(E.seenBy(room(CAB), [c2, c10], [2, 1, 2])).toEqual(["cam10", "cam2"]);
  });
  test("CON-VIS #58 INSIDE names the smallest id, not the first listed", () => {
    const b = { id: "b", min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1] };
    const a = { id: "a", min: [1.8, 0, 0.8], max: [2.2, 1.0, 1.2] };
    const r = state(camA(), [2, 0.6, 1.0], b, a);
    expect(r.state).toBe("INSIDE");
    expect(r.blockerId).toBe("a");
  });
});

describe("CON-VIS fix 3: error order and shell", () => {
  const withShell = (min: V3, max: V3) => ({ shell: { min, max }, proxies: [] as unknown[] });
  test("CON-VIS #60 PROXY_INVALID before OCCLUDER_INVALID", () => {
    const REF = { factorApplied: 1.0, basis: "GUESS" };
    const scene = E.loadScene({
      shell: { min: [0, 0, 0], max: [4, 2.5, 3] },
      furniture: [{ id: "bad", min: [1, 0, 1], max: [1, 1, 2] }],
      occluders: [],
      cameras: [{ id: "A", position: [2, 2, 0], yawDeg: 180, pitchDeg: 0, rollDeg: 0, fovDeg: 90, resolution: [1000, 1000] }],
      walkableFloor: { outer: [[0, 0], [4, 0], [4, 3], [0, 3]], holesRectXZ: [] },
      pointsTransform: { scale: 1.0, scaleRef: { ...REF } },
    });
    const scenario = E.loadScenario({
      hz: 10, scaleRef: { ...REF }, handsOrder: ["left", "right"],
      occluders: [{ id: "ghost", pivot: [1, 0, 1], interpolation: "linear", keyframes: [{ t: 0, rotYDeg: 0, pos: [1, 0, 1] }] }],
      subjects: [{ id: "S", label: "Subject A", frames: [{ t: 0, floorPos: [2, 0, 2], headingDeg: 0, handsWorld: [[1.9, 1, 2], [2.1, 1, 2]] }] }],
    });
    expectCode(() => E.runScenario(scene, scenario), "PROXY_INVALID");
  });
  test("CON-VIS #61 shell with zero width", () => {
    expectCode(() => E.pointState(withShell([0, 0, 0], [0, 2.5, 3]), camA(), [2, 1, 2]), "SHELL_INVALID");
  });
  test("CON-VIS #62 shell with NaN", () => {
    expectCode(() => E.pointState(withShell([0, 0, 0], [4, NaN, 3]), camA(), [2, 1, 2]), "SHELL_INVALID");
  });
  test("CON-VIS #63 shell shape error before camera outside", () => {
    const outside = cam("X", [2, 3, 0], 180, 0, 90, 1000, 1000);
    expectCode(() => E.pointState(withShell([0, 0, 0], [0, 2.5, 3]), outside, [2, 1, 2]), "SHELL_INVALID");
  });
});
