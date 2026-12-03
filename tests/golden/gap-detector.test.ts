// Tests contracts/gap-detector.md (CON-GAP). Frozen: add cases, never edit or delete one.
import { describe, expect, test } from "vitest";
import { E, expectCode, type V3 } from "./_api";

type Entry = { camId: string; distance: number; state: string; blockerId: string | null };
const SEEN = (camId = "A", distance = 2.5): Entry => ({ camId, distance, state: "SEEN", blockerId: null });
const BLK = (blockerId: string, distance = 2.5, camId = "A", state = "BLOCKED"): Entry => ({ camId, distance, state, blockerId });
const OOF = (camId = "A", distance = 2.5): Entry => ({ camId, distance, state: "OUT_OF_FRAME", blockerId: null });

type Opt = {
  hands?: boolean; observed?: boolean; hpc?: Entry[]; spc?: Entry[]; handsMean?: V3; floorPos?: V3;
};
function sample(tMs: number, o: Opt = {}) {
  const hands = o.hands ?? true;
  const observed = o.observed ?? true;
  return {
    tMs,
    observed,
    handsSeen: hands,
    handsMean: o.handsMean ?? ([2, 1, 2] as V3),
    floorPos: o.floorPos ?? ([2, 0, 2] as V3),
    handsPerCamera: o.hpc ?? (hands ? [SEEN()] : [BLK("cab")]),
    subjectPerCamera: o.spc ?? (observed ? [SEEN()] : [BLK("cab")]),
  };
}
/** "TTFF" -> samples at dt steps. Flag is handsSeen (gaps) or observed (unobserved), the other flag stays true. */
function series(s: string, flag: "hands" | "observed", dt = 100, extra: (i: number, on: boolean) => Opt = () => ({})) {
  return [...s.replace(/ /g, "")].map((ch, i) => {
    const on = ch === "T";
    return sample(i * dt, { [flag]: on, ...extra(i, on) });
  });
}
const detect = (samples: unknown[], options: Record<string, unknown> = {}) => E.detectEvents(samples, { dtMs: 100, ...options });
const gaps = (r: any[]) => r.filter((e) => e.type === "BLIND_SPOT_GAP");
const unobs = (r: any[]) => r.filter((e) => e.type === "SUBJECT_UNOBSERVED");

describe("CON-GAP run detection (hands flag)", () => {
  test("CON-GAP #1 exactly 400 ms fires", () => {
    const r = detect(series("TTFFFFTT", "hands"));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 200, endMs: 600, durationMs: 400, openEnded: false });
  });
  test("CON-GAP #2 300 ms does not fire", () => {
    expect(detect(series("TTFFFTTT", "hands"))).toHaveLength(0);
  });
  test("CON-GAP #3 one seen sample does not merge", () => {
    const r = detect(series("FFFFTFFFFT", "hands"));
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ startMs: 0, endMs: 400, durationMs: 400 });
    expect(r[1]).toMatchObject({ startMs: 500, endMs: 900, durationMs: 400 });
  });
  test("CON-GAP #4 open ended at 400 ms", () => {
    const r = detect(series("TTTTTTFFFF", "hands"));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 600, endMs: 1000, durationMs: 400, openEnded: true });
  });
  test("CON-GAP #5 open ended at 300 ms gives nothing", () => {
    expect(detect(series("TTTTTTFFF", "hands"))).toHaveLength(0);
  });
  test("CON-GAP #6 run at the first sample", () => {
    const r = detect(series("FFFFFT", "hands"));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      startMs: 0, endMs: 500, durationMs: 500, lastObservedCam: null, lastObservedMs: null, worldPin: null,
    });
  });
  test("CON-GAP #7 all seen", () => {
    expect(detect(series("TTTTTT", "hands"))).toHaveLength(0);
  });
  test("CON-GAP #8 all unseen, 6 samples", () => {
    const r = detect(series("FFFFFF", "hands"));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 0, endMs: 600, openEnded: true });
  });
  test("CON-GAP #9 empty list", () => {
    expect(detect([])).toEqual([]);
  });
  test("CON-GAP #10 dtMs 200, one unseen sample is 200 ms", () => {
    expect(detect(series("FT", "hands", 200), { dtMs: 200 })).toHaveLength(0);
  });
  test("CON-GAP #11 dtMs 200, two unseen samples fire", () => {
    const r = detect(series("FFT", "hands", 200), { dtMs: 200 });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 0, endMs: 400, durationMs: 400 });
  });
  test("CON-GAP #12 one sample with options.dtMs 400", () => {
    const r = E.detectEvents([sample(1000, { hands: false })], { dtMs: 400 });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 1000, endMs: 1400, durationMs: 400, openEnded: true, worldPin: null });
  });
});

describe("CON-GAP fields and attribution (BLIND_SPOT_GAP)", () => {
  const runOf = (entriesPerSample: Entry[][]) => {
    const s = entriesPerSample.map((hpc, i) => sample(i * 100, { hands: false, hpc }));
    return detect(s);
  };
  test("CON-GAP #13 pin is the last seen position, not the unseen one", () => {
    const s = [
      sample(900, { hands: true, handsMean: [2, 1, 2], hpc: [SEEN("A", 2.5)] }),
      ...[1000, 1100, 1200, 1300, 1400].map((t) =>
        sample(t, { hands: false, handsMean: [2, 0.5, 2], hpc: [BLK("cab", 2.5)] })),
      sample(1500, { hands: true }),
    ];
    const r = detect(s);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      type: "BLIND_SPOT_GAP", startMs: 1000, endMs: 1500, durationMs: 500, occluderId: "cab",
      lastObservedCam: "A", lastObservedMs: 900, openEnded: false,
    });
    expect(Array.from(r[0].worldPin)).toEqual([2, 1, 2]);
  });
  const four = (e: Entry[]) => runOf([e, e, e, e]);
  test("CON-GAP #14 nearest blocker wins", () => {
    expect(four([BLK("door", 3.0, "A"), BLK("cart", 2.0, "B")])[0].occluderId).toBe("cart");
  });
  test("CON-GAP #15 distance tie: smallest camId", () => {
    expect(four([BLK("door", 2.0, "A"), BLK("cart", 2.0, "B")])[0].occluderId).toBe("door");
  });
  test("CON-GAP #16 most frequent attribution", () => {
    const r = runOf([[BLK("door")], [BLK("door")], [BLK("cart")], [BLK("cart")], [BLK("cart")]]);
    expect(r[0].occluderId).toBe("cart");
  });
  test("CON-GAP #17 tie: first seen in the run", () => {
    const r = runOf([[BLK("door")], [BLK("cart")], [BLK("door")], [BLK("cart")]]);
    expect(r[0].occluderId).toBe("door");
  });
  test("CON-GAP #18 all out of frame is NO_COVERAGE", () => {
    expect(four([OOF("A"), OOF("B")])[0].occluderId).toBe("NO_COVERAGE");
  });
  test("CON-GAP #19 out-of-frame cameras are ignored", () => {
    expect(four([OOF("A"), BLK("cab", 2.5, "B")])[0].occluderId).toBe("cab");
  });
  test("CON-GAP #20 INSIDE counts as blocked", () => {
    expect(four([BLK("cab", 2.5, "A", "INSIDE"), BLK("cab", 2.5, "B", "INSIDE")])[0].occluderId).toBe("cab");
  });
  test("CON-GAP #21 INSIDE with an out-of-frame camera", () => {
    expect(four([BLK("cab", 2.0, "A", "INSIDE"), OOF("B")])[0].occluderId).toBe("cab");
  });
  test("CON-GAP #22 last seen camera by code-point order", () => {
    const s = [
      sample(0, { hands: true, hpc: [SEEN("cam2"), SEEN("cam10")] }),
      ...[100, 200, 300, 400].map((t) => sample(t, { hands: false, hpc: [BLK("cab", 2.5, "cam2")] })),
      sample(500, { hands: true }),
    ];
    expect(detect(s)[0].lastObservedCam).toBe("cam10");
  });
  test("CON-GAP #23 run at the first sample", () => {
    const r = detect(series("FFFFT", "hands"));
    expect(r[0].worldPin).toBeNull();
    expect(r[0].lastObservedCam).toBeNull();
    expect(r[0].lastObservedMs).toBeNull();
  });
});

describe("CON-GAP SUBJECT_UNOBSERVED", () => {
  // In these cases the hands stay seen (hands alone is 1 of 3 groups, so observed can be false) unless a case says otherwise.
  test("CON-GAP #24", () => {
    const r = detect(series("TTFFFFT", "observed"));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ type: "SUBJECT_UNOBSERVED", startMs: 200, endMs: 600, durationMs: 400 });
  });
  test("CON-GAP #25 hands unseen only: gap event only", () => {
    const s = [..."TTFFFFTT"].map((ch, i) => sample(i * 100, { observed: true, hands: ch === "T" }));
    const r = detect(s);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ type: "BLIND_SPOT_GAP", startMs: 200, endMs: 600 });
  });
  test("CON-GAP #26 both flags false: two events, gap first", () => {
    const s = [..."TTFFFFTT"].map((ch, i) => sample(i * 100, { observed: ch === "T", hands: ch === "T" }));
    const r = detect(s);
    expect(r).toHaveLength(2);
    expect(r.map((e: any) => e.type)).toEqual(["BLIND_SPOT_GAP", "SUBJECT_UNOBSERVED"]);
    for (const e of r) expect(e).toMatchObject({ startMs: 200, endMs: 600 });
  });
  test("CON-GAP #27 all cameras out of frame: NO_COVERAGE", () => {
    const s = [0, 100, 200, 300, 400].map((t) =>
      sample(t, { observed: t === 400, hands: true, spc: [OOF("A"), OOF("B")] }));
    const r = unobs(detect(s));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 0, endMs: 400, occluderId: "NO_COVERAGE", worldPin: null, lastObservedCam: null });
  });
  test("CON-GAP #28 pin is the last observed floorPos", () => {
    const s = [
      sample(0, { observed: true, floorPos: [1, 0, 1], spc: [SEEN("A"), SEEN("B")] }),
      ...[100, 200, 300, 400].map((t) => sample(t, { observed: false, hands: true, floorPos: [1, 0, 3] })),
      sample(500, { observed: true }),
    ];
    const r = unobs(detect(s));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 100, endMs: 500, durationMs: 400, lastObservedMs: 0, lastObservedCam: "A" });
    expect(Array.from(r[0].worldPin)).toEqual([1, 0, 1]);
  });
  test("CON-GAP #29 attribution from subjectPerCamera", () => {
    const s = [0, 100, 200, 300, 400].map((t) =>
      sample(t, { observed: t === 400, hands: true, spc: [BLK("cab", 2.5, "A"), OOF("B")] }));
    expect(unobs(detect(s))[0].occluderId).toBe("cab");
  });
  test("CON-GAP #30 head only seen for 500 ms: both events", () => {
    const s = [0, 100, 200, 300, 400, 500].map((t) => sample(t, { observed: t === 500, hands: t === 500 }));
    const r = detect(s);
    expect(r.map((e: any) => e.type)).toEqual(["BLIND_SPOT_GAP", "SUBJECT_UNOBSERVED"]);
    expect(gaps(r)).toHaveLength(1);
    expect(unobs(r)).toHaveLength(1);
  });
});

describe("CON-GAP errors", () => {
  const at = (...ts: number[]) => ts.map((t) => sample(t));
  test("CON-GAP #31 uneven steps", () => {
    expectCode(() => E.detectEvents(at(0, 100, 200, 350), {}), "SAMPLES_INVALID");
  });
  test("CON-GAP #32 duplicate tMs", () => {
    expectCode(() => E.detectEvents(at(0, 100, 100, 200), {}), "SAMPLES_INVALID");
  });
  test("CON-GAP #33 tMs not an integer", () => {
    expectCode(() => E.detectEvents(at(0, 100.5), {}), "SAMPLES_INVALID");
  });
  test("CON-GAP #34 one sample and no dtMs", () => {
    expectCode(() => E.detectEvents(at(0), {}), "SAMPLES_INVALID");
  });
  test("CON-GAP #35 missing handsMean, NaN floorPos", () => {
    const noHands: any = sample(100);
    delete noHands.handsMean;
    expectCode(() => E.detectEvents([sample(0), noHands], {}), "SAMPLES_INVALID");
    expectCode(() => E.detectEvents([sample(0), sample(100, { floorPos: [NaN, 0, 0] })], {}), "SAMPLES_INVALID");
  });
  test("CON-GAP #36 handsSeen true but no SEEN entry", () => {
    const bad = { ...sample(0), handsSeen: true, handsPerCamera: [BLK("cab")] };
    expectCode(() => E.detectEvents([bad, sample(100)], {}), "SAMPLES_INVALID");
  });
  test("CON-GAP #37 samples not increasing", () => {
    expectCode(() => E.detectEvents(at(0, 200, 100), {}), "SAMPLES_INVALID");
  });
});

// ---------------------------------------------------------------------------
// Cases added in fix 3 (contracts/gap-detector.md, "Cases added in fix 3"). Added in the "golden fix-3" pass.
// ---------------------------------------------------------------------------
describe("CON-GAP fix 3: pin uses only the hands that were seen", () => {
  const withHands = (tMs: number, hands: V3[], each: boolean[], o: Opt = {}) => ({
    ...sample(tMs, { hands: each.some(Boolean), ...o }),
    handsWorld: hands,
    handsSeenEach: each,
  });
  const unseenHands: V3[] = [[1.9, 0.5, 2], [2.1, 0.5, 2]];
  const build = (t200Hands: V3[], t200Each: boolean[]) => [
    withHands(0, [[1.9, 1, 2], [2.1, 0.5, 2]], [true, false], { handsMean: [2, 0.75, 2] }),
    withHands(100, [[1.9, 1, 2], [2.1, 0.5, 2]], [true, false], { handsMean: [2, 0.75, 2] }),
    withHands(200, t200Hands, t200Each, { handsMean: [2, 0.75, 2] }),
    ...[300, 400, 500, 600].map((t) => withHands(t, unseenHands, [false, false], { handsMean: [2, 0.5, 2] })),
    withHands(700, [[1.9, 1, 2], [2.1, 1, 2]], [true, true]),
  ];
  test("CON-GAP #38 pin is the seen left hand only, not the mean", () => {
    const r = detect(build([[1.9, 1, 2], [2.1, 0.5, 2]], [true, false]));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      type: "BLIND_SPOT_GAP", startMs: 300, endMs: 700, durationMs: 400, occluderId: "cab",
      lastObservedMs: 200, lastObservedCam: "A", openEnded: false,
    });
    expect(Array.from(r[0].worldPin)).toEqual([1.9, 1, 2]);
  });
  test("CON-GAP #39 both hands seen: pin is the mean of both", () => {
    const r = detect(build([[1.9, 1, 2], [2.1, 1, 2]], [true, true]));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 300, endMs: 700, durationMs: 400, lastObservedMs: 200 });
    r[0].worldPin.forEach((v: number, i: number) => expect(Math.abs(v - [2, 1, 2][i])).toBeLessThan(1e-9));
  });
  test("CON-GAP #40 handsSeen true but handsSeenEach all false", () => {
    const bad = { ...withHands(0, [[1.9, 1, 2], [2.1, 1, 2]], [false, false]), handsSeen: true };
    expectCode(() => detect([bad, sample(100)]), "SAMPLES_INVALID");
  });
  test("CON-GAP #41 handsWorld has 2 points, handsSeenEach has 1", () => {
    const bad = { ...sample(0), handsWorld: [[1.9, 1, 2], [2.1, 1, 2]], handsSeenEach: [true] };
    expectCode(() => detect([bad, sample(100)]), "SAMPLES_INVALID");
  });
});

describe("CON-GAP fix 3: validation", () => {
  const unseenWith = (entry: any) => [0, 100, 200, 300].map((t) => sample(t, { hands: false, hpc: [entry] }));
  test("CON-GAP #42 BLOCKED with blockerId null", () => {
    expectCode(() => detect(unseenWith({ camId: "A", distance: 2.5, state: "BLOCKED", blockerId: null })), "SAMPLES_INVALID");
  });
  test("CON-GAP #43 state in the wrong case", () => {
    expectCode(() => detect(unseenWith({ camId: "A", distance: 2.5, state: "blocked", blockerId: "cab" })), "SAMPLES_INVALID");
  });
  test("CON-GAP #44 INSIDE with an empty blockerId", () => {
    expectCode(() => detect(unseenWith({ camId: "A", distance: 2.5, state: "INSIDE", blockerId: "" })), "SAMPLES_INVALID");
  });
  test("CON-GAP #45 handsPerCamera contains null", () => {
    expectCode(() => detect([sample(0, { hands: false, hpc: [null as any] }), sample(100, { hands: false })]), "SAMPLES_INVALID");
  });
  test("CON-GAP #46 distance NaN", () => {
    expectCode(() => detect(unseenWith({ camId: "A", distance: NaN, state: "BLOCKED", blockerId: "cab" })), "SAMPLES_INVALID");
  });
  test("CON-GAP #47 options null behaves as {}", () => {
    const r = E.detectEvents(series("TTFFFFTT", "hands"), null);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ startMs: 200, endMs: 600, durationMs: 400, openEnded: false });
  });
  test("CON-GAP #48 options is a string", () => {
    expectCode(() => E.detectEvents(series("TTFFFFTT", "hands"), "x" as any), "SAMPLES_INVALID");
  });
});

describe("CON-GAP fix 3: distance ties are equal within EPS", () => {
  const four = (a: Entry, b: Entry) =>
    detect([0, 100, 200, 300].map((t) => sample(t, { hands: false, hpc: [a, b] })));
  test("CON-GAP #49 distances 2.0000000000000004 and 2.0: smaller camId wins", () => {
    expect(four(BLK("door", 2.0000000000000004, "A"), BLK("cart", 2.0, "B"))[0].occluderId).toBe("door");
  });
  test("CON-GAP #50 distances differ by 1e-7: nearer camera wins", () => {
    expect(four(BLK("door", 2.0000001, "A"), BLK("cart", 2.0, "B"))[0].occluderId).toBe("cart");
  });
});

describe("CON-GAP fix 3: fractional period", () => {
  // Times copied from the contract: round(k*1000/30).
  const T12 = [0, 33, 67, 100, 133, 167, 200, 233, 267, 300, 333, 367];
  const unseenAll = (ts: number[]) => ts.map((t) => sample(t, { hands: false, observed: false }));
  const DT = 1000 / 30;
  test("CON-GAP #51 12 samples at 30 Hz make 400 ms", () => {
    const r = E.detectEvents(unseenAll(T12), { dtMs: DT });
    expect(r.map((e: any) => e.type)).toEqual(["BLIND_SPOT_GAP", "SUBJECT_UNOBSERVED"]);
    for (const e of r) {
      expect(e.startMs).toBe(0);
      expect(Math.abs(e.durationMs - 400)).toBeLessThan(0.001);
      expect(Math.abs(e.endMs - 400)).toBeLessThan(0.001);
      expect(e.openEnded).toBe(true);
    }
  });
  test("CON-GAP #52 11 samples at 30 Hz are 366.67 ms: no event", () => {
    expect(E.detectEvents(unseenAll(T12.slice(0, 11)), { dtMs: DT })).toEqual([]);
  });
  test("CON-GAP #53 no dtMs: default 33 then a step of 34", () => {
    expectCode(() => E.detectEvents(unseenAll(T12), {}), "SAMPLES_INVALID");
  });
  test("CON-GAP #54 dtMs 0, NaN, -5", () => {
    for (const dtMs of [0, NaN, -5]) expectCode(() => E.detectEvents(series("TTFF", "hands"), { dtMs }), "SAMPLES_INVALID");
  });
  test("CON-GAP #55 step 101 with dtMs 100", () => {
    expectCode(() => E.detectEvents([sample(0), sample(100), sample(201)], { dtMs: 100 }), "SAMPLES_INVALID");
  });
});
