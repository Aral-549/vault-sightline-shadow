// Tests contracts/peel-state-machine.md (CON-PEEL). Frozen: add cases, never edit or delete one.
// Numbers not printed in the contract (case 2 and case 5 positions) come from _derive/derive.py.
import { describe, expect, test } from "vitest";
import { E, deg, expectCode, expectNoThrow, near, nearVec, type V3 } from "./_api";

const LOCKED = { position: [4, 2, 0] as V3, yawDeg: 0, pitchDeg: -30 };
// pivot = position + 4 * forward, forward = (0, -sin30, -cos30)  (on the optical axis, CON-CAM case 1)
const PIVOT: V3 = [4, 2 - 4 * Math.sin(deg(30)), -4 * Math.cos(deg(30))];
const cfg = (reducedMotion = false) => ({ lockedPose: LOCKED, pivot: PIVOT, reducedMotion });
const END: V3 = [5.2977, 2, -0.2522];

const act = (s: any, event: any) => E.step(s, event);
function pose(r: any, position: V3, yaw: number, pitch: number, digits = 4) {
  nearVec(r.pose.position, position, digits);
  near(r.pose.yawDeg, yaw, digits);
  near(r.pose.pitchDeg, pitch, digits);
}
const click = (tMs = 1000, wasPlaying = true) => ({ type: "contextmenu", tMs, wasPlaying });
/** LOCKED -> PEELING (1000) -> FREE (1350). Returns the FREE state. */
function toFree(reduced = false, wasPlaying = true, start = 1000) {
  let r = act(E.createPeel(cfg(reduced)), click(start, wasPlaying));
  if (!reduced) r = act(r.state, { type: "tick", tMs: start + 350 });
  expect(r.state.name).toBe("FREE");
  return r;
}

describe("CON-PEEL behaviour", () => {
  test("CON-PEEL #1 right-click starts the peel", () => {
    const r = act(E.createPeel(cfg()), click(1000, true));
    expect(r.state.name).toBe("PEELING");
    expect(r.state.startMs).toBe(1000);
    pose(r, LOCKED.position, 0, -30);
    expect(r.actions).toEqual(["PREVENT_DEFAULT", "PAUSE_VIDEO"]);
  });
  test("CON-PEEL #2 half way: a = 19.25 degrees", () => {
    const s = act(E.createPeel(cfg()), click()).state;
    const r = act(s, { type: "tick", tMs: 1175 });
    expect(r.state.name).toBe("PEELING");
    pose(r, [5.1421, 2, -0.1937], 19.25, -30);
  });
  test("CON-PEEL #3 after 350 ms: FREE at the end pose", () => {
    const s = act(E.createPeel(cfg()), click()).state;
    const r = act(s, { type: "tick", tMs: 1350 });
    expect(r.state.name).toBe("FREE");
    pose(r, END, 22, -30);
    expect(r.actions).toEqual(["ORBIT_ON"]);
  });
  test("CON-PEEL #4 one ms early is still PEELING", () => {
    const s = act(E.createPeel(cfg()), click()).state;
    const r = act(s, { type: "tick", tMs: 1349 });
    expect(r.state.name).toBe("PEELING");
    near(r.pose.yawDeg, 21.9999995, 7);
  });
  test("CON-PEEL #5 Esc while peeling returns from a = 19.25", () => {
    const s = act(E.createPeel(cfg()), click()).state;
    const esc = act(s, { type: "escape", tMs: 1175 });
    expect(esc.state.name).toBe("RETURNING");
    expect(esc.state.startMs).toBe(1175);
    expect(esc.actions).toEqual([]);
    const mid = act(esc.state, { type: "tick", tMs: 1325 });
    expect(mid.state.name).toBe("RETURNING");
    pose(mid, [4.1428, 2, -0.0242], 2.40625, -30);
    const end = act(mid.state, { type: "tick", tMs: 1475 });
    expect(end.state.name).toBe("LOCKED");
    pose(end, LOCKED.position, 0, -30);
    expect(end.actions).toEqual(["RESUME_VIDEO"]);
  });
  test("CON-PEEL #6 Esc in FREE from a free pose", () => {
    let r = toFree();
    r = act(r.state, { type: "orbitEnd", pose: { position: [0, 4, 4], yawDeg: 0, pitchDeg: -30 } });
    const esc = act(r.state, { type: "escape", tMs: 5000 });
    expect(esc.state.name).toBe("RETURNING");
    expect(esc.actions).toEqual(["ORBIT_OFF"]);
    const mid = act(esc.state, { type: "tick", tMs: 5150 });
    pose(mid, [3.5, 2.25, 0.5], 0, -30);
    const end = act(mid.state, { type: "tick", tMs: 5300 });
    expect(end.state.name).toBe("LOCKED");
    pose(end, [4, 2, 0], 0, -30);
  });
  test("CON-PEEL #7 Esc in LOCKED", () => {
    const s = E.createPeel(cfg());
    const r = act(s, { type: "escape", tMs: 1000 });
    expect(r.state.name).toBe("LOCKED");
    expect(r.actions).toEqual([]);
  });
  test("CON-PEEL #8 contextmenu while PEELING", () => {
    const s = act(E.createPeel(cfg()), click(1000)).state;
    const r = act(s, click(1100));
    expect(r.state.name).toBe("PEELING");
    expect(r.state.startMs).toBe(1000);
    expect(r.actions).toEqual(["PREVENT_DEFAULT"]);
  });
  test("CON-PEEL #9 contextmenu while FREE", () => {
    const r = act(toFree().state, click(3000));
    expect(r.state.name).toBe("FREE");
    expect(r.actions).toEqual(["PREVENT_DEFAULT"]);
  });
  test("CON-PEEL #10 returnButton in LOCKED", () => {
    const r = act(E.createPeel(cfg()), { type: "returnButton", tMs: 1000 });
    expect(r.state.name).toBe("LOCKED");
    expect(r.actions).toEqual([]);
  });
  test("CON-PEEL #11 reduced motion: FREE at once", () => {
    const r = act(E.createPeel(cfg(true)), click(1000, true));
    expect(r.state.name).toBe("FREE");
    pose(r, END, 22, -30);
    expect(r.actions).toEqual(["PREVENT_DEFAULT", "PAUSE_VIDEO", "ORBIT_ON"]);
  });
  test("CON-PEEL #12 reduced motion Esc in FREE, was not playing", () => {
    const free = toFree(true, false);
    const r = act(free.state, { type: "escape", tMs: 2000 });
    expect(r.state.name).toBe("LOCKED");
    pose(r, LOCKED.position, 0, -30);
    expect(r.actions).toEqual(["ORBIT_OFF"]);
  });
  test("CON-PEEL #12b reduced motion Esc or returnButton in FREE, was playing", () => {
    for (const type of ["escape", "returnButton"]) {
      const r = act(toFree(true, true).state, { type, tMs: 2000 });
      expect(r.state.name).toBe("LOCKED");
      expect(r.actions).toEqual(["ORBIT_OFF", "RESUME_VIDEO"]);
    }
  });
  function fullRun(wasPlaying: boolean) {
    const steps: string[][] = [];
    let r = act(E.createPeel(cfg()), click(1000, wasPlaying));
    steps.push(r.actions);
    r = act(r.state, { type: "tick", tMs: 1350 });
    steps.push(r.actions);
    r = act(r.state, { type: "escape", tMs: 2000 });
    steps.push(r.actions);
    r = act(r.state, { type: "tick", tMs: 2150 });
    steps.push(r.actions);
    expect(r.state.name).toBe("RETURNING");
    r = act(r.state, { type: "tick", tMs: 2300 });
    steps.push(r.actions);
    expect(r.state.name).toBe("LOCKED");
    return steps;
  }
  test("CON-PEEL #13 RESUME_VIDEO once, in the step that enters LOCKED", () => {
    const steps = fullRun(true);
    expect(steps.flat().filter((a) => a === "RESUME_VIDEO")).toHaveLength(1);
    expect(steps[steps.length - 1]).toContain("RESUME_VIDEO");
  });
  test("CON-PEEL #14 not playing: no RESUME_VIDEO, PAUSE_VIDEO still appears", () => {
    const steps = fullRun(false);
    expect(steps.flat()).not.toContain("RESUME_VIDEO");
    expect(steps[0]).toContain("PAUSE_VIDEO");
  });
  test("CON-PEEL #15 second Esc while RETURNING", () => {
    const free = toFree();
    const esc = act(free.state, { type: "escape", tMs: 2000 });
    const again = act(esc.state, { type: "escape", tMs: 2100 });
    expect(again.actions).toEqual([]);
    expect(again.state.name).toBe("RETURNING");
    expect(again.state.startMs).toBe(2000);
  });
  test("CON-PEEL #16 a long tick gap lands in FREE in one step", () => {
    const s = act(E.createPeel(cfg()), click(1000)).state;
    const r = act(s, { type: "tick", tMs: 6000 });
    expect(r.state.name).toBe("FREE");
    pose(r, END, 22, -30);
    expect(r.actions).toEqual(["ORBIT_ON"]);
  });
  test("CON-PEEL #17 Esc after 400 ms of PEELING: FREE first, then RETURNING from the end pose", () => {
    const s = act(E.createPeel(cfg()), click(1000)).state;
    const r = act(s, { type: "escape", tMs: 1400 });
    expect(r.actions).toEqual(["ORBIT_ON", "ORBIT_OFF"]);
    expect(r.state.name).toBe("RETURNING");
    pose(r, END, 22, -30);
  });
  test("CON-PEEL #18 RETURNING starts from the last orbitEnd pose", () => {
    const X = { position: [1, 3, 2] as V3, yawDeg: 40, pitchDeg: -10 };
    let r = act(toFree().state, { type: "orbitEnd", pose: X });
    r = act(r.state, { type: "escape", tMs: 3000 });
    expect(r.state.name).toBe("RETURNING");
    pose(r, X.position, 40, -10);
  });
  test("CON-PEEL #19 orbitEnd in LOCKED is ignored", () => {
    const r = act(E.createPeel(cfg()), { type: "orbitEnd", pose: { position: [9, 9, 9], yawDeg: 5, pitchDeg: 0 } });
    expect(r.state.name).toBe("LOCKED");
    pose(r, LOCKED.position, 0, -30);
  });
  test("CON-PEEL #20 return takes the shortest yaw turn", () => {
    let r = act(toFree().state, { type: "orbitEnd", pose: { position: [4, 2, 0], yawDeg: 350, pitchDeg: -30 } });
    r = act(r.state, { type: "escape", tMs: 4000 });
    r = act(r.state, { type: "tick", tMs: 4150 });
    near(r.pose.yawDeg, -1.25, 4);
  });
  test("CON-PEEL #21 event earlier than startMs gives elapsed 0", () => {
    const s = act(E.createPeel(cfg()), click(1000)).state;
    const r = act(s, { type: "tick", tMs: 900 });
    expect(r.state.name).toBe("PEELING");
    pose(r, LOCKED.position, 0, -30);
  });
});

describe("CON-PEEL pivot (createPeel)", () => {
  const origin: V3 = [0, 1.5, 0];
  const camCfg = (pivot: V3) => ({ lockedPose: { position: origin, yawDeg: 0, pitchDeg: 0 }, pivot, reducedMotion: false });
  const offAxis = (degOff: number): V3 => [
    origin[0] + 4 * -Math.sin(deg(degOff)), origin[1], origin[2] + 4 * -Math.cos(deg(degOff)),
  ];
  test("CON-PEEL #22 exactly 1.0 degree off axis is ok", () => {
    expectNoThrow(() => E.createPeel(camCfg(offAxis(1.0))));
  });
  test("CON-PEEL #23 1.1 degrees off axis", () => {
    expectCode(() => E.createPeel(camCfg(offAxis(1.1))), "PIVOT_OFF_AXIS");
  });
  test("CON-PEEL #24 pivot at the camera", () => {
    expectCode(() => E.createPeel(camCfg([0, 1.5, 0])), "PIVOT_OFF_AXIS");
  });
  test("CON-PEEL #25 pivot behind the camera", () => {
    expectCode(() => E.createPeel(camCfg([0, 1.5, 4])), "PIVOT_OFF_AXIS");
  });
  test("CON-PEEL #26 pivot on the axis", () => {
    expectNoThrow(() => E.createPeel(camCfg([0, 1.5, -4])));
  });
});

// ---------------------------------------------------------------------------
// Cases added in fix 3 (contracts/peel-state-machine.md, "Cases added in fix 3"). Added in the "golden fix-3" pass.
// Pose numbers: contract text and reports/derive-fix-3.py (a = 19.25 -> x 5.1421, z -0.1937).
// ---------------------------------------------------------------------------
describe("CON-PEEL fix 3: event checks", () => {
  const locked = () => E.createPeel(cfg());
  test("CON-PEEL #27 tick with NaN tMs, state unchanged", () => {
    const s = locked();
    const before = structuredClone(s);
    expectCode(() => act(s, { type: "tick", tMs: NaN }), "PEEL_EVENT_INVALID");
    expect(s).toStrictEqual(before);
  });
  test("CON-PEEL #28 unknown event type", () => {
    expectCode(() => act(locked(), { type: "foo", tMs: 1 }), "PEEL_EVENT_INVALID");
  });
  test("CON-PEEL #29 orbitEnd with a NaN pose", () => {
    const free = toFree().state;
    expectCode(
      () => act(free, { type: "orbitEnd", pose: { position: [NaN, 2, 0], yawDeg: 0, pitchDeg: -30 } }),
      "PEEL_EVENT_INVALID",
    );
  });
  test("CON-PEEL #30 tMs not an integer", () => {
    expectCode(() => act(locked(), { type: "tick", tMs: 1000.5 }), "PEEL_EVENT_INVALID");
  });
  test("CON-PEEL #32 null event", () => {
    expectCode(() => act(locked(), null), "PEEL_EVENT_INVALID");
  });
  test("CON-PEEL #33 tick without tMs", () => {
    expectCode(() => act(locked(), { type: "tick" }), "PEEL_EVENT_INVALID");
  });
  test("CON-PEEL #34 orbitEnd without pose", () => {
    expectCode(() => act(toFree().state, { type: "orbitEnd" }), "PEEL_EVENT_INVALID");
  });
  test("CON-PEEL #35 contextmenu with wasPlaying as a string", () => {
    expectCode(() => act(locked(), { type: "contextmenu", tMs: 1000, wasPlaying: "yes" }), "PEEL_EVENT_INVALID");
  });
});

describe("CON-PEEL fix 3: plain-data state", () => {
  test("CON-PEEL #31 a cloned state steps to the same result", () => {
    const s = act(E.createPeel(cfg()), click(1000, true)).state;
    const tick = { type: "tick", tMs: 1175 };
    const results = [act(s, tick), act(structuredClone(s), tick), act(JSON.parse(JSON.stringify(s)), tick)];
    for (const r of results) {
      expect(r.state.name).toBe("PEELING");
      expect(r.state.startMs).toBe(1000);
      pose(r, [5.1421, 2, -0.1937], 19.25, -30);
      expect(r.actions).toEqual([]);
    }
  });
  test("CON-PEEL #40 the initial state is plain data", () => {
    const config = cfg();
    const s = E.createPeel(config);
    expect(Object.keys(s).sort()).toEqual(["config", "freePose", "name", "startMs", "startPose", "wasPlaying"]);
    expect(s.name).toBe("LOCKED");
    expect(s.startMs).toBeNull();
    expect(s.startPose).toBeNull();
    expect(s.wasPlaying).toBe(false);
    expect(s.freePose).toBeNull();
    expect(s.config).toEqual(config);
    expect(s.config).not.toBe(config);
    expect(JSON.parse(JSON.stringify(s))).toStrictEqual(s);
  });
});

describe("CON-PEEL fix 3: config checks", () => {
  const origin: V3 = [0, 1.5, 0];
  const camCfg = (pivot: V3, reducedMotion: unknown = false) => ({
    lockedPose: { position: origin, yawDeg: 0, pitchDeg: 0 }, pivot, reducedMotion,
  });
  test("CON-PEEL #36 createPeel(null)", () => {
    expectCode(() => E.createPeel(null), "PEEL_CONFIG_INVALID");
  });
  test("CON-PEEL #37 NaN pivot is a shape error, before PIVOT_OFF_AXIS", () => {
    expectCode(() => E.createPeel(camCfg([NaN, 0, -4])), "PEEL_CONFIG_INVALID");
  });
  test("CON-PEEL #38 reducedMotion as a string", () => {
    expectCode(() => E.createPeel(camCfg([0, 1.5, -4], "false")), "PEEL_CONFIG_INVALID");
  });
  test("CON-PEEL #39 the machine keeps its own copy of the config", () => {
    const c = cfg(false);
    const s = E.createPeel(c);
    c.reducedMotion = true;
    const r = act(s, { type: "contextmenu", tMs: 1000, wasPlaying: true });
    expect(r.state.name).toBe("PEELING");
  });
});

// Added in fix 4 (adversarial-2 M7). Contract: CON-PEEL #41.
describe("CON-PEEL fix 4", () => {
  test("CON-PEEL #41 step(null, tick) throws PEEL_CONFIG_INVALID", () => {
    expectCode(() => act(null, { type: "tick", tMs: 0 }), "PEEL_CONFIG_INVALID");
  });
  test("CON-PEEL #41 step(undefined, tick) throws PEEL_CONFIG_INVALID", () => {
    expectCode(() => act(undefined, { type: "tick", tMs: 0 }), "PEEL_CONFIG_INVALID");
  });
});
