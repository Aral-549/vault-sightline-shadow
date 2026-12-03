// Tests contracts/observed-rule.md (CON-OBS). Frozen: add cases, never edit or delete one.
// Cases 1 to 8 give only seen flags. The test builds each flag from geometry in the CON-VIS room (camera A, proxy cab):
//   seen point (2,1,2) is SEEN, blocked point (2,0.5,2) is BLOCKED by cab (CON-VIS #1, #5, checked in _derive/derive.py).
// Head and torso come from the frame's headWorld / torsoWorld override (allowed by CON-OBS "Inputs").
import { describe, expect, test } from "vitest";
import { CAB, E, camA, camB, expectCode, near, room, type V3 } from "./_api";

const SEEN_PT: V3 = [2, 1, 2];
const BLOCKED_PT: V3 = [2, 0.5, 2];
const HANDS_SEEN: V3[] = [[1.9, 1, 2], [2.1, 1, 2]];
const HANDS_BLOCKED: V3[] = [[1.9, 0.5, 2], [2.1, 0.5, 2]];

const flagFrame = (head: boolean, torso: boolean, hands: boolean) => ({
  floorPos: [2, 0, 2] as V3,
  headWorld: head ? SEEN_PT : BLOCKED_PT,
  torsoWorld: torso ? SEEN_PT : BLOCKED_PT,
  handsWorld: hands ? HANDS_SEEN : HANDS_BLOCKED,
});
const subjectS = (hands: V3[] = HANDS_BLOCKED) => ({ floorPos: [2, 0, 2] as V3, handsWorld: hands });
const observe = (frame: unknown, cams = [camA()], ...proxies: unknown[]) =>
  E.observe(room(...(proxies.length ? proxies : [CAB])), cams, frame);

describe("CON-OBS groups", () => {
  const table: Array<[number, boolean, boolean, boolean, boolean, number]> = [
    [1, true, true, true, true, 3],
    [2, true, true, false, true, 2],
    [3, false, true, true, true, 2],
    [4, true, false, true, true, 2],
    [5, true, false, false, false, 1],
    [6, false, false, true, false, 1],
    [7, false, false, false, false, 0],
  ];
  for (const [n, h, t, hd, observed, groups] of table) {
    test(`CON-OBS #${n}`, () => {
      const r = observe(flagFrame(h, t, hd));
      expect(r.observed).toBe(observed);
      expect(r.groupsSeen).toBe(groups);
    });
  }
  test("CON-OBS #8 one hand seen is enough", () => {
    const r = observe({ ...flagFrame(false, false, false), handsWorld: [HANDS_SEEN[0], HANDS_BLOCKED[1]] });
    expect(r.hands.seen).toBe(true);
  });
  test("CON-OBS #9 geometry with camera A", () => {
    const r = observe(subjectS());
    expect(r.observed).toBe(true);
    expect(r.groupsSeen).toBe(2);
    expect(r.hands).toEqual({ seen: false, cameras: [] });
    expect(r.head).toEqual({ seen: true, cameras: ["A"] });
    expect(r.torso).toEqual({ seen: true, cameras: ["A"] });
  });
  test("CON-OBS #10 add camera B", () => {
    const r = observe(subjectS(), [camA(), camB()]);
    expect(r.groupsSeen).toBe(3);
    expect(r.hands.cameras).toEqual(["B"]);
    expect(r.head.cameras).toEqual(["A", "B"]);
  });
});

describe("CON-OBS per-camera summary", () => {
  // Cases 11 to 14 (contract fixed in fix 2): per-point states are injected directly, no geometry.
  // ASSUMED API (from reports/adversarial-1.md F2): summariseCamera(camId, points[{state, blockerId, distance}], meanDistance).
  // Each point's `distance` is its distance from camera A (contract rel offsets), meanDistance is camera -> mean of the points.
  // Expected numbers are the contract's; meanDistance inputs are sqrt(2), sqrt(4.5625), 3, 3 (math.dist, by hand).
  const pt = (state: string, blockerId: string | null, distance: number) => ({ state, blockerId, distance });
  test("CON-OBS #11 tie: left hand first", () => {
    const e = E.summariseCamera("A", [pt("BLOCKED", "door", 2.0), pt("BLOCKED", "cart", 2.0)], Math.SQRT2);
    expect(e).toMatchObject({ camId: "A", state: "BLOCKED", blockerId: "door" });
    near(e.distance, 1.4142, 4);
  });
  test("CON-OBS #12 nearer hand wins: INSIDE cart", () => {
    const e = E.summariseCamera("A", [pt("BLOCKED", "door", 2.5), pt("INSIDE", "cart", 2.0)], Math.sqrt(4.5625));
    expect(e).toMatchObject({ camId: "A", state: "INSIDE", blockerId: "cart" });
    near(e.distance, 2.136, 4);
  });
  test("CON-OBS #13 any hand SEEN wins", () => {
    const e = E.summariseCamera("A", [pt("SEEN", null, 2.0), pt("BLOCKED", "door", 4.0)], 3.0);
    expect(e).toMatchObject({ camId: "A", state: "SEEN", blockerId: null });
    near(e.distance, 3.0, 4);
  });
  test("CON-OBS #14 OUT_OF_FRAME and OUTSIDE_SHELL give OUT_OF_FRAME", () => {
    const e = E.summariseCamera("A", [pt("OUT_OF_FRAME", null, 2.0), pt("OUTSIDE_SHELL", null, 4.0)], 3.0);
    expect(e).toMatchObject({ camId: "A", state: "OUT_OF_FRAME", blockerId: null });
    near(e.distance, 3.0, 4);
  });
  test("CON-OBS #15 one hand blocked, one out of frame", () => {
    const r = observe({ floorPos: [2, 0, 2], handsWorld: [[1.9, 0.5, 2.0], [2.1, 0.5, 0.4]] });
    const e = r.handsPerCamera[0];
    expect(e.camId).toBe("A");
    expect(e.state).toBe("BLOCKED");
    expect(e.blockerId).toBe("cab");
    near(e.distance, 1.9209, 4);
  });
  test("CON-OBS #16 hands inside cab", () => {
    const r = observe({ floorPos: [2, 0, 2], handsWorld: [[1.9, 0.6, 1.0], [2.1, 0.6, 1.0]] });
    const e = r.handsPerCamera[0];
    expect(e.state).toBe("INSIDE");
    expect(e.blockerId).toBe("cab");
    near(e.distance, 1.7205, 4);
  });
});

describe("CON-OBS pin position", () => {
  const pins = (series: Array<[boolean, V3]>) => E.pinPositions(series.map(([observed, floorPos]) => ({ observed, floorPos })));
  test("CON-OBS #17 pin stays at the last observed position", () => {
    const p = pins([[true, [1, 0, 1]], [false, [1, 0, 2]], [false, [1, 0, 3]]]);
    expect(Array.from(p[1])).toEqual([1, 0, 1]);
    expect(Array.from(p[2])).toEqual([1, 0, 1]);
  });
  test("CON-OBS #18 no earlier observed frame gives null", () => {
    const p = pins([[false, [1, 0, 1]], [false, [1, 0, 2]], [true, [2, 0, 2]]]);
    expect(p[0]).toBeNull();
    expect(p[1]).toBeNull();
  });
  test("CON-OBS #19 pin follows the latest observed frame", () => {
    const p = pins([[true, [1, 0, 1]], [false, [9, 0, 9]], [true, [4, 0, 1]], [false, [9, 0, 9]]]);
    expect(Array.from(p[1])).toEqual([1, 0, 1]);
    expect(Array.from(p[3])).toEqual([4, 0, 1]);
  });
});

describe("CON-OBS errors", () => {
  test("CON-OBS #20 empty handsWorld", () => {
    expectCode(() => observe({ floorPos: [2, 0, 2], handsWorld: [] }), "SUBJECT_INVALID");
  });
  test("CON-OBS #21 no floorPos", () => {
    expectCode(() => observe({ handsWorld: HANDS_BLOCKED }), "SUBJECT_INVALID");
  });
  test("CON-OBS #22 NaN hand point", () => {
    expectCode(() => observe({ floorPos: [2, 0, 2], handsWorld: [[NaN, 0.5, 2], [2.1, 0.5, 2]] }), "SUBJECT_INVALID");
  });
  test("CON-OBS #23 three hand points", () => {
    expectCode(() => observe({ floorPos: [2, 0, 2], handsWorld: [[1.9, 0.5, 2], [2.0, 0.5, 2], [2.1, 0.5, 2]] }), "SUBJECT_INVALID");
  });
});

// ---------------------------------------------------------------------------
// Cases added in fix 3 (contracts/observed-rule.md, "Cases added in fix 3"). Added in the "golden fix-3" pass.
// ---------------------------------------------------------------------------
describe("CON-OBS fix 3", () => {
  test("CON-OBS #24 subject shape error comes before camera placement", () => {
    const outside = { id: "A", position: [2, 3, 0], yawDeg: 180, pitchDeg: 0, rollDeg: 0, vFovDeg: 90, imageW: 1000, imageH: 1000 };
    expectCode(() => observe({ floorPos: [2, 0, 2], handsWorld: [] }, [outside as any]), "SUBJECT_INVALID");
  });
  test("CON-OBS #25 pinPositions with a NaN floorPos", () => {
    expectCode(
      () => E.pinPositions([{ observed: true, floorPos: [NaN, 0, 0] }, { observed: false, floorPos: [1, 0, 1] }]),
      "SUBJECT_INVALID",
    );
  });
  test("CON-OBS #26 pinPositions with observed as a string", () => {
    expectCode(() => E.pinPositions([{ observed: "false", floorPos: [1, 0, 1] }]), "SUBJECT_INVALID");
  });
  test("CON-OBS #27 pinPositions(null)", () => {
    expectCode(() => E.pinPositions(null), "SUBJECT_INVALID");
  });
  test("CON-OBS #28 no cameras", () => {
    const r = observe(subjectS(), []);
    expect(r.observed).toBe(false);
    expect(r.groupsSeen).toBe(0);
    for (const g of [r.head, r.torso, r.hands]) expect(g).toEqual({ seen: false, cameras: [] });
    expect(r.handsSeen).toEqual([false, false]);
    expect(r.handsPerCamera).toEqual([]);
    expect(r.subjectPerCamera).toEqual([]);
  });
  test("CON-OBS #29 one hand inside cab, the other seen", () => {
    const r = observe({ floorPos: [2, 0, 2], handsWorld: [[1.9, 0.6, 1.0], [2.1, 1.0, 2.0]] });
    expect(r.hands).toEqual({ seen: true, cameras: ["A"] });
    expect(r.handsSeen).toEqual([false, true]);
  });
  test("CON-OBS #30 per-hand flags: left seen, right blocked", () => {
    const r = observe({ floorPos: [2, 0, 2], handsWorld: [[1.9, 1.0, 2.0], [2.1, 0.5, 2.0]] });
    expect(r.handsSeen).toEqual([true, false]);
    expect(r.hands).toEqual({ seen: true, cameras: ["A"] });
    expect(r.groupsSeen).toBe(3);
    expect(r.observed).toBe(true);
  });
});
