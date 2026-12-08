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

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep copy of plain data (numbers, strings, booleans, null, arrays, plain objects). NaN is kept. */
function clone<T>(v: T): T {
  if (Array.isArray(v)) return v.map(clone) as unknown as T;
  if (isObj(v)) {
    const out: Json = {};
    for (const k of Object.keys(v)) out[k] = clone(v[k]);
    return out as T;
  }
  return v;
}

/** A list field: missing means empty, present but not a list is the given error (F12). */
function listOf(v: unknown, code: 'CAMERA_INVALID' | 'PROXY_INVALID' | 'OCCLUDER_INVALID' | 'SUBJECT_INVALID', name: string): Json[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every(isObj)) throw new EngineError(code, `${name} is not a list of objects`);
  return v as Json[];
}

export function loadScene(input: Json): Scene {
  // Deep copy first: the loaded scene never shares an object with the input (F12).
  const json = clone(input);
  if (!isObj(json)) throw new EngineError('SHELL_INVALID', 'scene is not an object');
  validateShell(json.shell);
  const cameras: Camera[] = listOf(json.cameras, 'CAMERA_INVALID', 'cameras').map((c: Json) => {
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
    shell: { min: json.shell.min, max: json.shell.max },
    proxies: listOf(json.furniture, 'PROXY_INVALID', 'furniture').map((f: Json) => ({ id: f.id, min: f.min, max: f.max })),
    occluders: listOf(json.occluders, 'OCCLUDER_INVALID', 'occluders').map(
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

export function loadScenario(input: Json): Scenario {
  const json = clone(input);
  if (!isObj(json)) throw new EngineError('SAMPLES_INVALID', 'scenario is not an object');
  const subjects = listOf(json.subjects, 'SUBJECT_INVALID', 'subjects');
  const trackedObjects = json.trackedObjects !== undefined
    ? listOf(json.trackedObjects, 'SUBJECT_INVALID', 'trackedObjects').map((o: Json) => ({
        id: o.id,
        category: o.category,
        label: o.label,
        ...(o.staticInScan !== undefined ? { staticInScan: o.staticInScan } : {}),
        ...(o.geometry !== undefined ? { geometry: o.geometry } : {}),
        frames: o.frames ?? [],
      }))
    : undefined;
  return {
    hz: json.hz,
    scaleRef: json.scaleRef,
    handsOrder: json.handsOrder,
    occluders: listOf(json.occluders, 'OCCLUDER_INVALID', 'occluders').map(
      (o: Json): ScenarioOccluder => ({
        id: o.id,
        pivot: o.pivot,
        interpolation: o.interpolation,
        keyframes: o.keyframes,
      }),
    ),
    subjects: subjects.map((s: Json) => ({
      id: s.id,
      label: s.label,
      ...(s.motionClipFile !== undefined ? { motionClipFile: s.motionClipFile } : {}),
      frames: s.frames ?? [],
    })),
    ...(trackedObjects !== undefined ? { trackedObjects } : {}),
  };
}

// ---------- runScenario ----------

export interface RunFrame {
  tMs: number;
  observed: boolean;
  groupsSeen: number;
  head: { seen: boolean };
  torso: { seen: boolean };
  /** One flag per hand in handsOrder (left, right). The app draws a hand only when its flag is true. */
  handsSeen: boolean[];
  pin: { pos: Vec3 | null } | null;
}

export interface RunSpan {
  frames: RunFrame[];
  events: GapEvent[];
}

export interface RunResult {
  subjects: { id: string; spans: RunSpan[]; outsideRoom: { startMs: number; endMs: number }[] }[];
  events: GapEvent[];
}

const bad = (m: string): never => {
  throw new EngineError('SAMPLES_INVALID', m);
};

interface PreparedFrame {
  tMs: number;
  frame: SubjectFrame;
  inside: boolean;
}

export function runScenario(scene: Scene, scenario: Scenario): RunResult {
  // 1. Scale guard first. Nothing else runs before it.
  checkScale(scene, scenario);

  // 2. Shape errors, README order: shell, cameras, proxies, occluders, subjects, then samples (hz, times).
  validateShell(scene.shell);
  const cams = validateCameras(scene.cameras ?? []);
  const shellOccs = scene.occluders ?? [];
  const scenOccs = scenario.occluders ?? [];
  const fixed = prepareProxies(
    scene.proxies ?? [],
    Array.isArray(shellOccs) ? shellOccs.filter((o) => o && typeof o.id === 'string').map((o) => o.id) : [],
  );
  validateOccluders(shellOccs, scenOccs);
  prepareProxies(shellOccs.map((s) => occluderProxy(s, scenOccs.find((o) => o.id === s.id), 0))); // shapes of the leaves

  const rawSubjects = scenario.subjects ?? [];
  if (!Array.isArray(rawSubjects)) throw new EngineError('SUBJECT_INVALID', 'subjects is not a list');
  const subjectIds = new Set<string>();
  const shaped = rawSubjects.map((subj) => {
    if (!subj || typeof subj.id !== 'string' || subj.id === '' || subjectIds.has(subj.id)) {
      throw new EngineError('SUBJECT_INVALID', `subject id ${String(subj?.id)}`);
    }
    subjectIds.add(subj.id);
    if (!Array.isArray(subj.frames ?? [])) throw new EngineError('SUBJECT_INVALID', `subject ${subj.id}: frames`);
    for (const f of subj.frames ?? []) {
      if (!f || !isFiniteNum(f.t)) throw new EngineError('SUBJECT_INVALID', `subject ${subj.id}: frame t`);
      subjectPoints(f); // SUBJECT_INVALID
    }
    return subj;
  });

  const hz = scenario.hz;
  if (!isFiniteNum(hz) || hz <= 0) bad('hz');
  const dtMs = 1000 / (hz as number); // not rounded (F1)
  if (dtMs < 1) bad('hz is above 1000');

  // Times and spans. Still shape (SAMPLES_INVALID), so they come before any placement error.
  const prepared = shaped.map((subj) => {
    let prev = -Infinity;
    const frames: PreparedFrame[] = (subj.frames ?? []).map((f: SubjectFrame) => {
      const tMs = Math.round(f.t * 1000);
      if (!(tMs > prev)) bad(`subject ${subj.id}: tMs not strictly increasing`);
      if (prev !== -Infinity && tMs - prev - dtMs <= -1) bad(`subject ${subj.id}: step ${tMs - prev} ms is below ${dtMs} ms`);
      prev = tMs;
      return { tMs, frame: f, inside: inShell(scene.shell, f.floorPos) };
    });
    return { id: subj.id, frames };
  });

  // 3. Placement errors.
  checkPlacement(cams, scene.shell, fixed); // posed occluders are checked per frame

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
    // Kept frames (inside the shell) go into spans. A step of dtMs + 1 ms or more starts a new span.
    const groups: PreparedFrame[][] = [];
    const outsideRoom: { startMs: number; endMs: number }[] = [];
    let cur: PreparedFrame[] = [];
    let lastKept: number | null = null;
    let lastOutside: number | null = null; // tMs of the previous frame when it was left out
    for (const f of subj.frames) {
      if (!f.inside) {
        if (cur.length) groups.push(cur);
        cur = [];
        lastKept = null;
        // Adjacent left-out frames make one range. A missing stretch of time between them ends it.
        const open = outsideRoom[outsideRoom.length - 1];
        if (lastOutside !== null && open && f.tMs - lastOutside - dtMs < 1) open.endMs = f.tMs + dtMs;
        else outsideRoom.push({ startMs: f.tMs, endMs: f.tMs + dtMs });
        lastOutside = f.tMs;
        continue;
      }
      lastOutside = null;
      if (lastKept !== null && f.tMs - lastKept - dtMs >= 1) {
        groups.push(cur);
        cur = [];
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
        handsWorld: o.handsWorld,
        handsSeenEach: o.handsSeen,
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
          head: { seen: o.head.seen },
          torso: { seen: o.torso.seen },
          handsSeen: [...o.handsSeen],
          pin: pins[i],
        })),
        events,
      };
    });
    subjects.push({ id: subj.id, spans, outsideRoom });
  }

  return { subjects, events: sortEvents(allEvents) };
}
