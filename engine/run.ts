import { checkScale } from './scale';
import { EngineError, isFiniteNum } from './errors';
import { floorRectFromOuter } from './coverage';
import { detectEvents, sortEvents, type GapEvent, type GapSample } from './gaps';
import { computePins, observePrepared, subjectPoints } from './observed';
import {
  checkPlacement,
  inShell,
  occluderProxy,
  prepareProxies,
  validateOccluders,
  validateShell,
} from './visibility';
import { validateCameras } from './camera';
import type {
  Camera,
  Scenario,
  ScenarioOccluder,
  Scene,
  ShellOccluder,
  SubjectFrame,
  Vec3,
} from './types';
import type { Proxy } from './types';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ---------- loaders (data names -> contract names) ----------

export function loadScene(json: Json): Scene {
  const cameras: Camera[] = (json.cameras ?? []).map((c: Json) => {
    const res = c.resolution;
    if (!Array.isArray(res) || res.length !== 2) throw new EngineError('CAMERA_INVALID', `camera ${c.id}: resolution`);
    return {
      id: c.id,
      position: c.position,
      yawDeg: c.yawDeg,
      pitchDeg: c.pitchDeg,
      rollDeg: c.rollDeg,
      vFovDeg: c.fovDeg,
      imageW: res[0],
      imageH: res[1],
    };
  });
  const scene: Scene = {
    shell: { min: json.shell?.min, max: json.shell?.max },
    proxies: (json.furniture ?? []).map((f: Json) => ({ id: f.id, min: f.min, max: f.max })),
    occluders: (json.occluders ?? []).map(
      (o: Json): ShellOccluder => ({
        id: o.id,
        localMin: o.localMin,
        localMax: o.localMax,
        shellPivot: o.pivot,
        keyframes: o.keyframes,
      }),
    ),
    cameras,
    holes: json.walkableFloor?.holesRectXZ ?? [],
    floorOuter: json.walkableFloor?.outer,
  };
  if (json.walkableFloor?.outer) {
    try {
      scene.floorRect = floorRectFromOuter(json.walkableFloor.outer);
    } catch {
      // Left undefined: computeCoverage raises FLOOR_NOT_RECT when it needs the rectangle.
    }
  }
  const pt = json.pointsTransform;
  if (pt) {
    scene.scaleRef = pt.scaleRef;
    scene.scale = pt.scale;
  }
  return scene;
}

export function loadScenario(json: Json): Scenario {
  return {
    hz: json.hz,
    scaleRef: json.scaleRef,
    handsOrder: json.handsOrder,
    occluders: (json.occluders ?? []).map(
      (o: Json): ScenarioOccluder => ({
        id: o.id,
        pivot: o.pivot,
        interpolation: o.interpolation,
        keyframes: o.keyframes,
      }),
    ),
    subjects: (json.subjects ?? []).map((s: Json) => ({ id: s.id, label: s.label, frames: s.frames ?? [] })),
  };
}

// ---------- runScenario ----------

export interface RunFrame {
  tMs: number;
  observed: boolean;
  groupsSeen: number;
  pin: { pos: Vec3 | null } | null;
}

export interface RunSpan {
  frames: RunFrame[];
  events: GapEvent[];
}

export interface RunResult {
  subjects: { id: string; spans: RunSpan[] }[];
  events: GapEvent[];
}

const bad = (m: string): never => {
  throw new EngineError('SAMPLES_INVALID', m);
};

export function runScenario(scene: Scene, scenario: Scenario): RunResult {
  // 1. Scale guard first. Nothing else runs before it.
  checkScale(scene, scenario);

  // 2. Shape errors in CON-VIS order: cameras, proxies, occluders, then hz.
  const cams = validateCameras(scene.cameras ?? []);
  validateShell(scene.shell);
  const fixed = prepareProxies(scene.proxies ?? []);
  const shellOccs = scene.occluders ?? [];
  const scenOccs = scenario.occluders ?? [];
  validateOccluders(shellOccs, scenOccs);
  const dtMs = Math.round(1000 / (scenario.hz as number));
  if (!isFiniteNum(scenario.hz) || scenario.hz <= 0 || !Number.isFinite(dtMs) || dtMs < 1) bad('hz');
  checkPlacement(cams, scene.shell, fixed); // posed occluders are checked per frame

  // Subjects: shape + time checks before any geometry, so errors do not depend on frame order.
  const prepared = (scenario.subjects ?? []).map((subj) => {
    let prev = -Infinity;
    const frames = (subj.frames ?? []).map((f: SubjectFrame) => {
      if (!f || !isFiniteNum(f.t)) bad(`subject ${subj.id}: frame t`);
      const tMs = Math.round(f.t * 1000);
      if (!(tMs > prev)) bad(`subject ${subj.id}: tMs not strictly increasing`);
      prev = tMs;
      subjectPoints(f); // SUBJECT_INVALID
      return { tMs, frame: f };
    });
    return { id: subj.id, frames };
  });

  const cache = new Map<number, ReturnType<typeof prepareProxies>>();
  const proxiesAt = (tMs: number) => {
    let p = cache.get(tMs);
    if (!p) {
      const posed: Proxy[] = shellOccs.map((s) =>
        occluderProxy(s, scenOccs.find((o) => o.id === s.id), tMs),
      );
      p = [...fixed, ...prepareProxies(posed)];
      checkPlacement(cams, scene.shell, p);
      cache.set(tMs, p);
    }
    return p;
  };

  const subjects: RunResult['subjects'] = [];
  const allEvents: GapEvent[] = [];

  for (const subj of prepared) {
    // Keep frames inside the shell; split into spans.
    const groups: { tMs: number; frame: SubjectFrame }[][] = [];
    let cur: { tMs: number; frame: SubjectFrame }[] = [];
    let lastKept: number | null = null;
    for (const f of subj.frames) {
      if (!inShell(scene.shell, f.frame.floorPos)) {
        if (cur.length) groups.push(cur);
        cur = [];
        lastKept = null;
        continue;
      }
      if (lastKept !== null) {
        const step = f.tMs - lastKept;
        if (step < dtMs) bad(`subject ${subj.id}: step ${step} ms is below dtMs ${dtMs}`);
        if (step > dtMs) {
          groups.push(cur);
          cur = [];
        }
      }
      cur.push(f);
      lastKept = f.tMs;
    }
    if (cur.length) groups.push(cur);

    const spans: RunSpan[] = groups.map((g) => {
      const obs = g.map((f) => ({ f, o: observePrepared(f.frame, cams, scene.shell, proxiesAt(f.tMs)) }));
      const samples: GapSample[] = obs.map(({ f, o }) => ({
        tMs: f.tMs,
        observed: o.observed,
        handsSeen: o.hands.seen,
        handsMean: o.handsMean,
        floorPos: f.frame.floorPos,
        handsPerCamera: o.handsPerCamera,
        subjectPerCamera: o.subjectPerCamera,
      }));
      const pins = computePins(samples.map((s) => ({ observed: s.observed, floorPos: s.floorPos })));
      const events = detectEvents(samples, { subjectId: subj.id, dtMs });
      allEvents.push(...events);
      return {
        frames: obs.map(({ f, o }, i) => ({
          tMs: f.tMs,
          observed: o.observed,
          groupsSeen: o.groupsSeen,
          pin: pins[i],
        })),
        events,
      };
    });
    subjects.push({ id: subj.id, spans });
  }

  return { subjects, events: sortEvents(allEvents) };
}
