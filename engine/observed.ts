import { EPS } from './camera';
import { EngineError, isVec3 } from './errors';
import {
  cmp,
  pointStatePrepared,
  validateWorld,
  type PreparedProxy,
  type World,
} from './visibility';
import type { Box, Camera, PointStateName, SubjectFrame, Vec3 } from './types';

export const HEAD_HEIGHT = 1.6;
export const TORSO_HEIGHT = 1.2;
export const MIN_GROUPS = 2;

export interface GroupResult {
  seen: boolean;
  cameras: string[];
}

export interface CameraEntry {
  camId: string;
  state: 'SEEN' | 'BLOCKED' | 'INSIDE' | 'OUT_OF_FRAME';
  distance: number;
  blockerId: string | null;
}

export interface ObservedResult {
  observed: boolean;
  groupsSeen: number;
  head: GroupResult;
  torso: GroupResult;
  hands: GroupResult;
  /** One flag per hand, in handsWorld order (left, right): seen by at least one camera. */
  handsSeen: boolean[];
  /** The hand points that were tested, same order as handsSeen. */
  handsWorld: Vec3[];
  handsPerCamera: CameraEntry[];
  subjectPerCamera: CameraEntry[];
  /** Hands mean, used by CON-GAP samples. */
  handsMean: Vec3;
}

/** Shape check of one subject frame. */
export function subjectPoints(frame: SubjectFrame): { head: Vec3; torso: Vec3; hands: Vec3[] } {
  const f = frame as Partial<SubjectFrame> | undefined;
  if (!f || !isVec3(f.floorPos)) throw new EngineError('SUBJECT_INVALID', 'floorPos');
  const hw = f.handsWorld;
  if (!Array.isArray(hw) || hw.length < 1 || hw.length > 2 || !hw.every(isVec3)) {
    throw new EngineError('SUBJECT_INVALID', 'handsWorld');
  }
  if (f.headWorld !== undefined && !isVec3(f.headWorld)) throw new EngineError('SUBJECT_INVALID', 'headWorld');
  if (f.torsoWorld !== undefined && !isVec3(f.torsoWorld)) throw new EngineError('SUBJECT_INVALID', 'torsoWorld');
  const [x, y, z] = f.floorPos;
  // shortcut: upright body only, no posture; upgrade if a scenario has crouching or sitting people.
  return {
    head: f.headWorld ?? [x, y + HEAD_HEIGHT, z],
    torso: f.torsoWorld ?? [x, y + TORSO_HEIGHT, z],
    hands: hw.map((h) => [...h] as Vec3),
  };
}

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mean = (pts: Vec3[]): Vec3 => [
  pts.reduce((s, p) => s + p[0], 0) / pts.length,
  pts.reduce((s, p) => s + p[1], 0) / pts.length,
  pts.reduce((s, p) => s + p[2], 0) / pts.length,
];

export interface PointInput {
  state: PointStateName;
  blockerId: string | null;
  /** Euclidean distance camera -> this point. */
  distance: number;
}

/**
 * Per-camera summary of a set of points (CON-OBS). `meanDistance` = camera to the mean of the points.
 * Any SEEN wins. Else the nearer BLOCKED/INSIDE point (tie: first in the list). Else OUT_OF_FRAME.
 */
export function summariseCamera(camId: string, points: PointInput[], meanDistance: number): CameraEntry {
  if (points.some((p) => p.state === 'SEEN')) {
    return { camId, state: 'SEEN', distance: meanDistance, blockerId: null };
  }
  let best: PointInput | null = null;
  for (const p of points) {
    if (p.state !== 'BLOCKED' && p.state !== 'INSIDE') continue;
    if (best === null || p.distance < best.distance - EPS) best = p; // tie within EPS: first in list (F18)
  }
  if (best) {
    return { camId, state: best.state as 'BLOCKED' | 'INSIDE', distance: meanDistance, blockerId: best.blockerId };
  }
  return { camId, state: 'OUT_OF_FRAME', distance: meanDistance, blockerId: null };
}

/** No validation. cameras valid + sorted by id by the caller is not required: output is in camera-id order. */
export function observePrepared(
  frame: SubjectFrame,
  cams: Required<Camera>[],
  shell: Box,
  pps: PreparedProxy[],
): ObservedResult {
  const { head, torso, hands } = subjectPoints(frame);
  const all: Vec3[] = [head, torso, ...hands];
  const handsMean = mean(hands);
  const allMean = mean(all);
  const sorted = [...cams].sort((a, b) => cmp(a.id, b.id));

  const group = { head: new Set<string>(), torso: new Set<string>(), hands: new Set<string>() };
  const handSeen: boolean[] = hands.map(() => false);
  const handsPerCamera: CameraEntry[] = [];
  const subjectPerCamera: CameraEntry[] = [];

  for (const cam of sorted) {
    const states = all.map((p) => {
      const s = pointStatePrepared(cam, p, shell, pps);
      return { state: s.state, blockerId: s.blockerId, distance: dist(cam.position, p) } as PointInput;
    });
    if (states[0].state === 'SEEN') group.head.add(cam.id);
    if (states[1].state === 'SEEN') group.torso.add(cam.id);
    states.slice(2).forEach((s, i) => {
      if (s.state === 'SEEN') {
        handSeen[i] = true;
        group.hands.add(cam.id);
      }
    });
    handsPerCamera.push(summariseCamera(cam.id, states.slice(2), dist(cam.position, handsMean)));
    subjectPerCamera.push(summariseCamera(cam.id, states, dist(cam.position, allMean)));
  }

  const g = (s: Set<string>): GroupResult => ({ seen: s.size > 0, cameras: [...s].sort(cmp) });
  const head_ = g(group.head), torso_ = g(group.torso), hands_ = g(group.hands);
  const groupsSeen = [head_, torso_, hands_].filter((x) => x.seen).length;
  return {
    observed: groupsSeen >= MIN_GROUPS,
    groupsSeen,
    head: head_,
    torso: torso_,
    hands: hands_,
    handsSeen: handSeen,
    handsWorld: hands,
    handsPerCamera,
    subjectPerCamera,
    handsMean,
  };
}

/** Public: `observe(world, cameras, frame)`. Validates everything, then evaluates one subject frame. */
export function observe(world: World, cameras: Camera[], frame: SubjectFrame): ObservedResult {
  // F6: the subject is a shape check, so it comes before placement errors.
  const v = validateWorld(cameras, world.shell, world.proxies ?? [], undefined, () => {
    subjectPoints(frame);
  });
  return observePrepared(frame, v.cameras, world.shell, v.pps);
}

/** Pin position per frame: `null` when observed or unknown, else the last observed floorPos. */
export function pinPositions(series: { observed: boolean; floorPos: Vec3 }[]): (Vec3 | null)[] {
  return computePins(series).map((p) => (p ? p.pos : null));
}

/**
 * Pin rule. Input: one presence span in time order. Output per frame: `null` when observed,
 * else `{pos}` = floorPos of the latest earlier observed frame, or `{pos:null}` ("position unknown").
 * The floorPos of an unobserved frame is never used.
 * Input check (F8): a list of `{observed: boolean, floorPos: 3 finite numbers}`, else SUBJECT_INVALID.
 */
export function computePins(series: { observed: boolean; floorPos: Vec3 }[]): ({ pos: Vec3 | null } | null)[] {
  if (!Array.isArray(series)) throw new EngineError('SUBJECT_INVALID', 'series is not a list');
  series.forEach((f, i) => {
    if (!f || typeof f.observed !== 'boolean' || !isVec3(f.floorPos)) {
      throw new EngineError('SUBJECT_INVALID', `series[${i}]`);
    }
  });
  let last: Vec3 | null = null;
  return series.map((f) => {
    if (f.observed) {
      last = f.floorPos;
      return null;
    }
    return { pos: last ? ([...last] as Vec3) : null };
  });
}
