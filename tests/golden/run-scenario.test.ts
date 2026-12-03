// Tests contracts/run-scenario.md (CON-RUN). Frozen: add cases, never edit or delete one.
// The tiny scene is the contract's own. Geometry of S and S2 was re-checked in _derive/derive.py:
//   hands y 1.0: head, torso, both hands SEEN by A.   hands y 0.5: hands BLOCKED by cab, head and torso SEEN.
//   S2 at z 0.04: every point is d = 0.04 < 0.05 from A, so OUT_OF_FRAME.
import { describe, expect, test } from "vitest";
import { E, expectCode, type V3 } from "./_api";

const REF = { factorApplied: 1.0, basis: "GUESS" };

function sceneJson(opts: { noCameras?: boolean; cameraPosition?: V3 } = {}) {
  return {
    shell: { min: [0, 0, 0], max: [4, 2.5, 3], doorOpening: { min: [0, 0, 0], max: [0.1, 1, 0.1] } },
    furniture: [{ id: "cab", min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1], kind: "fixed", label: "Cabinet" }],
    occluders: [],
    cameras: opts.noCameras
      ? []
      : [{ id: "A", position: opts.cameraPosition ?? [2, 2, 0], yawDeg: 180, pitchDeg: 0, rollDeg: 0, fovDeg: 90, resolution: [1000, 1000] }],
    walkableFloor: { outer: [[0, 0], [4, 0], [4, 3], [0, 3]], holesRectXZ: [] },
    pointsTransform: { scale: 1.0, scaleRef: { ...REF } },
  };
}
const frame = (t: number, handsY: number, floorPos: V3 = [2, 0, 2], handX: [number, number] = [1.9, 2.1], z = floorPos[2]) => ({
  t, floorPos, headingDeg: 0, handsWorld: [[handX[0], handsY, z], [handX[1], handsY, z]],
});
const subjectS = (frames: unknown[]) => ({ id: "S", label: "Subject A", frames });
const scenarioJson = (subjects: unknown[], extra: Record<string, unknown> = {}) => ({
  hz: 10, scaleRef: { ...REF }, handsOrder: ["left", "right"], occluders: [], subjects, ...extra,
});
const run = (scene: any, scenario: any) => E.runScenario(E.loadScene(scene), E.loadScenario(scenario));
const ts = (list: number[], y: (t: number) => number = () => 1.0) => list.map((t) => frame(t, y(t)));
const S2 = () => ({
  id: "S2", label: "Subject B",
  frames: [0, 0.1, 0.2, 0.3, 0.4].map((t) => frame(t, 0.5, [2, 0, 0.04], [1.9, 2.1], 0.04)),
});

describe("CON-RUN loaders", () => {
  test("CON-RUN #L1 camera field names", () => {
    const json: any = sceneJson();
    json.cameras = [{
      id: "cam1", position: [0.12, 2.6, 0.12], yawDeg: -112.1, pitchDeg: -63.9, rollDeg: 0.0, fovDeg: 50.0, resolution: [1280, 720],
    }];
    expect(E.loadScene(json).cameras[0]).toMatchObject({
      id: "cam1", position: [0.12, 2.6, 0.12], yawDeg: -112.1, pitchDeg: -63.9, rollDeg: 0, vFovDeg: 50, imageW: 1280, imageH: 720,
    });
  });
  test("CON-RUN #L2 scaleRef and scale", () => {
    const scene = E.loadScene(sceneJson());
    expect(scene.scaleRef.factorApplied).toBe(1.0);
    expect(scene.scale).toBe(1.0);
  });
  test("CON-RUN #L3 resolution with one number", () => {
    const json: any = sceneJson();
    json.cameras[0].resolution = [1280];
    expectCode(() => E.loadScene(json), "CAMERA_INVALID");
  });
});

describe("CON-RUN behaviour", () => {
  test("CON-RUN #1 hands hidden for 400 ms by the cabinet", () => {
    const frames = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map((t) => frame(t, t >= 0.2 && t <= 0.5 ? 0.5 : 1.0));
    const r = run(sceneJson(), scenarioJson([subjectS(frames)]));
    const spans = r.subjects[0].spans;
    expect(spans).toHaveLength(1);
    expect(spans[0].frames).toHaveLength(8);
    spans[0].frames.forEach((f: any, i: number) => {
      expect(f.observed).toBe(true);
      expect(f.groupsSeen).toBe(i >= 2 && i <= 5 ? 2 : 3);
      expect(f.pin).toBeNull();
    });
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({
      type: "BLIND_SPOT_GAP", subjectId: "S", startMs: 200, endMs: 600, durationMs: 400, occluderId: "cab",
      lastObservedCam: "A", lastObservedMs: 100, openEnded: false,
    });
    expect(Array.from(r.events[0].worldPin)).toEqual([2.0, 1.0, 2.0]);
    expect(r.events.filter((e: any) => e.type === "SUBJECT_UNOBSERVED")).toHaveLength(0);
  });
  test("CON-RUN #2 a missing stretch is two spans, no events", () => {
    const r = run(sceneJson(), scenarioJson([subjectS(ts([0, 0.1, 0.2, 0.8, 0.9]))]));
    const spans = r.subjects[0].spans;
    expect(spans.map((s: any) => s.frames.length)).toEqual([3, 2]);
    expect(r.events).toEqual([]);
  });
  test("CON-RUN #3 scale mismatch first, no visibility call before it", () => {
    const scene = E.loadScene(sceneJson({ cameraPosition: [NaN, 2, 0] }));
    let touched = 0;
    // A counting proxy: any CON-VIS / CON-OBS call must read the cameras, so a read count of 0 means none ran.
    scene.cameras = new Proxy(scene.cameras, { get(t: any, k: any, r: any) { touched++; return Reflect.get(t, k, r); } });
    const scenario = E.loadScenario(scenarioJson([subjectS(ts([0, 0.1]))], { scaleRef: { factorApplied: 1.2, basis: "GUESS" } }));
    expectCode(() => E.runScenario(scene, scenario), "SCALE_MISMATCH");
    expect(touched).toBe(0);
  });
  test("CON-RUN #4 step smaller than dtMs", () => {
    expectCode(() => run(sceneJson(), scenarioJson([subjectS(ts([0.0, 0.05]))])), "SAMPLES_INVALID");
  });
  test("CON-RUN #5 same t twice", () => {
    expectCode(() => run(sceneJson(), scenarioJson([subjectS(ts([0.0, 0.1, 0.1]))])), "SAMPLES_INVALID");
  });
  test("CON-RUN #6 hz missing", () => {
    const scenario: any = scenarioJson([subjectS(ts([0, 0.1]))]);
    delete scenario.hz;
    expectCode(() => run(sceneJson(), scenario), "SAMPLES_INVALID");
  });
  test("CON-RUN #7 a frame outside the shell is dropped and ends the span", () => {
    const frames = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((t) => frame(t, 1.0, t === 0.3 ? [2, 0, 3.5] : [2, 0, 2]));
    const r = run(sceneJson(), scenarioJson([subjectS(frames)]));
    const spans = r.subjects[0].spans;
    expect(spans.map((s: any) => s.frames.map((f: any) => f.tMs))).toEqual([[0, 100, 200], [400, 500, 600]]);
  });
  test("CON-RUN #8 subject outside every camera's view", () => {
    const r = run(sceneJson(), scenarioJson([S2()]));
    const frames = r.subjects[0].spans[0].frames;
    expect(frames).toHaveLength(5);
    for (const f of frames) {
      expect(f.observed).toBe(false);
      expect(f.pin).toEqual({ pos: null });
    }
    expect(r.events.map((e: any) => e.type)).toEqual(["BLIND_SPOT_GAP", "SUBJECT_UNOBSERVED"]);
    for (const e of r.events) {
      expect(e).toMatchObject({
        startMs: 0, endMs: 500, durationMs: 500, occluderId: "NO_COVERAGE", worldPin: null,
        lastObservedCam: null, lastObservedMs: null, openEnded: true,
      });
    }
  });
  test("CON-RUN #9 events of two subjects are sorted", () => {
    const sFrames = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map((t) => frame(t, t >= 0.2 && t <= 0.5 ? 0.5 : 1.0));
    const r = run(sceneJson(), scenarioJson([subjectS(sFrames), S2()]));
    expect(r.events.map((e: any) => [e.subjectId, e.type, e.startMs])).toEqual([
      ["S2", "BLIND_SPOT_GAP", 0],
      ["S2", "SUBJECT_UNOBSERVED", 0],
      ["S", "BLIND_SPOT_GAP", 200],
    ]);
  });
  test("CON-RUN #10 float noise in t rounds to 300 ms", () => {
    const r = run(sceneJson(), scenarioJson([subjectS(ts([0, 0.1, 0.2, 0.30000000000000004, 0.4]))]));
    const spans = r.subjects[0].spans;
    expect(spans).toHaveLength(1);
    expect(spans[0].frames.map((f: any) => f.tMs)).toEqual([0, 100, 200, 300, 400]);
  });
  test("CON-RUN #11 scenario occluder with no shell occluder", () => {
    const ghost = { id: "ghost", pivot: [1, 0, 1], interpolation: "linear", keyframes: [{ t: 0, rotYDeg: 0, pos: [1, 0, 1] }] };
    expectCode(() => run(sceneJson(), scenarioJson([subjectS(ts([0, 0.1]))], { occluders: [ghost] })), "OCCLUDER_INVALID");
  });
  test("CON-RUN #12 scene with no cameras", () => {
    const r = run(sceneJson({ noCameras: true }), scenarioJson([subjectS(ts([0, 0.1, 0.2, 0.3, 0.4, 0.5]))]));
    expect(r.events.length).toBeGreaterThan(0);
    for (const e of r.events) expect(e.occluderId).toBe("NO_COVERAGE");
    expect(r.events.map((e: any) => e.type)).toEqual(["BLIND_SPOT_GAP", "SUBJECT_UNOBSERVED"]);
  });
});
