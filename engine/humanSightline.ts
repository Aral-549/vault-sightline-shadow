import { EPS, cameraBasis, validateCamera } from './camera';
import { EngineError, isFiniteNum, isVec3 } from './errors';
import { HEAD_HEIGHT, observe, subjectPoints, type ObservedResult } from './observed';
import type { Box, Camera, PointStateName, SubjectFrame, Vec3 } from './types';
import {
  checkPlacement,
  cmp,
  pointStatePrepared,
  prepareProxies,
  validateShell,
  type PreparedProxy,
  type World,
} from './visibility';

export const DUMMY_DEFAULT_RADIUS = 0.22;
export const DUMMY_HAND_OFFSET = 0.22;
export const DUMMY_HAND_HEIGHT = 0.9;
export const HUMAN_DEFAULT_VFOV_DEG = 65;
export const HUMAN_DEFAULT_W = 1600;
export const HUMAN_DEFAULT_H = 900;

const MIN_OBSTACLE_Y = 0.05;
const MAX_OBSTACLE_Y = 1.75;
const SOLVER_PASSES = 4;

export interface StepDummyResult {
  pos: Vec3;
  blocked: boolean;
  blockerId: string | null;
}

export interface ProbeDummyInput {
  floorPos: Vec3;
  yawDeg: number;
  headWorld?: Vec3;
  torsoWorld?: Vec3;
  handsWorld?: Vec3[];
}

export type HumanObserver =
  | {
      kind: 'dummy';
      floorPos: Vec3;
      yawDeg: number;
      pitchDeg: number;
      vFovDeg?: number;
      imageW?: number;
      imageH?: number;
      maxRange?: number;
      eyePos?: Vec3;
    }
  | {
      kind: 'subject';
      id: string;
      observed: boolean;
      headSeen: boolean;
      floorPos: Vec3;
      yawDeg: number;
      pitchDeg: number;
      vFovDeg?: number;
      imageW?: number;
      imageH?: number;
      maxRange?: number;
      eyePos?: Vec3;
    };

export type HumanTarget =
  | {
      kind: 'dummy';
      floorPos: Vec3;
      handsWorld?: Vec3[];
      headWorld?: Vec3;
      torsoWorld?: Vec3;
    }
  | {
      kind: 'subject';
      id: string;
      observed: boolean;
      headSeen: boolean;
      torsoSeen: boolean;
      handsSeen: boolean[];
      floorPos: Vec3;
      handsWorld: Vec3[];
      headWorld?: Vec3;
      torsoWorld?: Vec3;
    };

export interface HumanPartState {
  state: PointStateName | 'TARGET_PART_UNVERIFIED';
  blockerId: string | null;
}

export interface HumanSightlineResult {
  status: 'OK' | 'OBSERVER_NOT_OBSERVED' | 'TARGET_NOT_OBSERVED';
  canSeeAny: boolean;
  parts: {
    head: HumanPartState;
    torso: HumanPartState;
    hands: HumanPartState[];
  } | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function defaultHands(floorPos: Vec3, yawDeg: number): Vec3[] {
  const { right } = cameraBasis({ yawDeg, pitchDeg: 0 });
  const hy = floorPos[1] + DUMMY_HAND_HEIGHT;
  return [
    [floorPos[0] - DUMMY_HAND_OFFSET * right[0], hy, floorPos[2] - DUMMY_HAND_OFFSET * right[2]],
    [floorPos[0] + DUMMY_HAND_OFFSET * right[0], hy, floorPos[2] + DUMMY_HAND_OFFSET * right[2]],
  ];
}

function toLocalXZ(pp: PreparedProxy, x: number, z: number): [number, number] {
  if (!pp.pivot) return [x, z];
  const dx = x - pp.pivot[0], dz = z - pp.pivot[2];
  return [dx * pp.c - dz * pp.s, dx * pp.s + dz * pp.c];
}

function toWorldXZ(pp: PreparedProxy, lx: number, lz: number): [number, number] {
  if (!pp.pivot) return [lx, lz];
  return [pp.pivot[0] + lx * pp.c + lz * pp.s, pp.pivot[2] - lx * pp.s + lz * pp.c];
}

function validateWorldShell(world: World): { shell: Box; pps: PreparedProxy[] } {
  if (!isObj(world)) throw new EngineError('SHELL_INVALID', 'world');
  validateShell(world.shell);
  const pps = prepareProxies(world.proxies ?? []);
  return { shell: world.shell, pps };
}

/**
 * Move the user-controlled Probe Dummy along the floor, clamping inside `world.shell`
 * and resolving horizontal collisions against floor-overlapping fixed/oriented proxies.
 */
export function stepDummyPos(
  world: World,
  pos: Vec3,
  deltaXZ: [number, number],
  radius = DUMMY_DEFAULT_RADIUS,
): StepDummyResult {
  const { shell, pps } = validateWorldShell(world);
  if (!isVec3(pos)) throw new EngineError('POINT_INVALID', 'pos');
  if (!Array.isArray(deltaXZ) || deltaXZ.length !== 2 || !isFiniteNum(deltaXZ[0]) || !isFiniteNum(deltaXZ[1])) {
    throw new EngineError('POINT_INVALID', 'deltaXZ');
  }
  if (!isFiniteNum(radius) || radius <= 0 || radius > 1.0) {
    throw new EngineError('POINT_INVALID', 'radius');
  }

  const minX = shell.min[0] + radius;
  const maxX = shell.max[0] - radius;
  const minZ = shell.min[2] + radius;
  const maxZ = shell.max[2] - radius;
  if (minX > maxX + EPS || minZ > maxZ + EPS) {
    throw new EngineError('FLOOR_RECT_OUTSIDE_SHELL', 'shell smaller than dummy diameter');
  }

  const floorY = shell.min[1];
  const rawX = pos[0] + deltaXZ[0];
  const rawZ = pos[2] + deltaXZ[1];
  let x = clamp(rawX, minX, maxX);
  let z = clamp(rawZ, minZ, maxZ);
  let shellClamped = Math.abs(x - rawX) > EPS || Math.abs(z - rawZ) > EPS;

  const obstacles = pps
    .filter((pp) => pp.min[1] < floorY + MAX_OBSTACLE_Y - EPS && pp.max[1] > floorY + MIN_OBSTACLE_Y + EPS)
    .sort((a, b) => cmp(a.id, b.id));

  let pushedId: string | null = null;
  for (let pass = 0; pass < SOLVER_PASSES; pass++) {
    let moved = false;
    for (const pp of obstacles) {
      const [lx, lz] = toLocalXZ(pp, x, z);
      const loX = pp.min[0] - radius;
      const hiX = pp.max[0] + radius;
      const loZ = pp.min[2] - radius;
      const hiZ = pp.max[2] + radius;
      if (lx > loX + EPS && lx < hiX - EPS && lz > loZ + EPS && lz < hiZ - EPS) {
        const dL = lx - loX;
        const dR = hiX - lx;
        const dB = lz - loZ;
        const dF = hiZ - lz;
        const best = Math.min(dL, dR, dB, dF);
        let nx = lx, nz = lz;
        if (Math.abs(best - dL) <= EPS) nx = loX;
        else if (Math.abs(best - dR) <= EPS) nx = hiX;
        else if (Math.abs(best - dB) <= EPS) nz = loZ;
        else nz = hiZ;
        [x, z] = toWorldXZ(pp, nx, nz);
        if (pushedId === null || cmp(pp.id, pushedId) < 0) pushedId = pp.id;
        moved = true;
      }
    }
    if (!moved) break;
  }

  const cx = clamp(x, minX, maxX);
  const cz = clamp(z, minZ, maxZ);
  if (Math.abs(cx - x) > EPS || Math.abs(cz - z) > EPS) shellClamped = true;
  x = cx;
  z = cz;

  const blockerId = pushedId ?? (shellClamped ? 'SHELL' : null);
  return { pos: [x, floorY, z], blocked: blockerId !== null, blockerId };
}

/**
 * Evaluate which fixed CCTV cameras observe the Probe Dummy using CON-OBS / CON-VIS rules.
 */
export function probeDummyCctv(world: World, cameras: Camera[], dummy: ProbeDummyInput): ObservedResult {
  validateWorldShell(world);
  if (!isObj(dummy) || !isVec3(dummy.floorPos) || !isFiniteNum(dummy.yawDeg)) {
    throw new EngineError('SUBJECT_INVALID', 'dummy');
  }
  const handsWorld = dummy.handsWorld ?? defaultHands(dummy.floorPos, dummy.yawDeg);
  const frame: SubjectFrame = {
    t: 0,
    floorPos: dummy.floorPos,
    handsWorld,
    ...(dummy.headWorld !== undefined ? { headWorld: dummy.headWorld } : {}),
    ...(dummy.torsoWorld !== undefined ? { torsoWorld: dummy.torsoWorld } : {}),
  };
  return observe(world, cameras, frame);
}

function parseObserver(observer: HumanObserver): { gated: boolean; eyeCam: Required<Camera> } {
  if (!isObj(observer) || (observer.kind !== 'dummy' && observer.kind !== 'subject')) {
    throw new EngineError('SUBJECT_INVALID', 'observer kind');
  }
  if (!isVec3(observer.floorPos)) throw new EngineError('SUBJECT_INVALID', 'observer floorPos');
  if (observer.eyePos !== undefined && !isVec3(observer.eyePos)) {
    throw new EngineError('SUBJECT_INVALID', 'observer eyePos');
  }
  let gated = false;
  let id = '__dummy_eye';
  if (observer.kind === 'subject') {
    if (
      typeof observer.id !== 'string' ||
      !observer.id ||
      typeof observer.observed !== 'boolean' ||
      typeof observer.headSeen !== 'boolean'
    ) {
      throw new EngineError('SUBJECT_INVALID', 'observer subject');
    }
    id = observer.id;
    gated = !observer.observed || !observer.headSeen;
  }
  const fp = observer.floorPos;
  const eyeCam = validateCamera({
    id,
    position: observer.eyePos ?? [fp[0], fp[1] + HEAD_HEIGHT, fp[2]],
    yawDeg: observer.yawDeg,
    pitchDeg: observer.pitchDeg,
    rollDeg: 0,
    vFovDeg: observer.vFovDeg ?? HUMAN_DEFAULT_VFOV_DEG,
    imageW: observer.imageW ?? HUMAN_DEFAULT_W,
    imageH: observer.imageH ?? HUMAN_DEFAULT_H,
    ...(observer.maxRange !== undefined ? { maxRange: observer.maxRange } : {}),
  });
  return { gated, eyeCam };
}

function parseTarget(target: HumanTarget): {
  gated: boolean;
  headSeen: boolean;
  torsoSeen: boolean;
  handsSeen: boolean[] | null;
  pts: { head: Vec3; torso: Vec3; hands: Vec3[] };
} {
  if (!isObj(target) || (target.kind !== 'dummy' && target.kind !== 'subject')) {
    throw new EngineError('SUBJECT_INVALID', 'target kind');
  }
  if (!isVec3(target.floorPos)) throw new EngineError('SUBJECT_INVALID', 'target floorPos');

  const handsWorld = target.kind === 'dummy' ? (target.handsWorld ?? defaultHands(target.floorPos, 0)) : target.handsWorld;
  const pts = subjectPoints({
    t: 0,
    floorPos: target.floorPos,
    handsWorld,
    ...(target.headWorld !== undefined ? { headWorld: target.headWorld } : {}),
    ...(target.torsoWorld !== undefined ? { torsoWorld: target.torsoWorld } : {}),
  });

  if (target.kind === 'dummy') {
    return { gated: false, headSeen: true, torsoSeen: true, handsSeen: null, pts };
  }
  if (
    typeof target.id !== 'string' ||
    !target.id ||
    typeof target.observed !== 'boolean' ||
    typeof target.headSeen !== 'boolean' ||
    typeof target.torsoSeen !== 'boolean' ||
    !Array.isArray(target.handsSeen) ||
    target.handsSeen.length !== pts.hands.length ||
    !target.handsSeen.every((x) => typeof x === 'boolean')
  ) {
    throw new EngineError('SUBJECT_INVALID', 'target subject');
  }
  return {
    gated: !target.observed,
    headSeen: target.headSeen,
    torsoSeen: target.torsoSeen,
    handsSeen: target.handsSeen,
    pts,
  };
}

/**
 * Evaluate what `observer` (Probe Dummy or CCTV-observed Subject) can see of `target`
 * inside `world`, enforcing strict CCTV honesty gates so unobserved data is never invented.
 */
export function evaluateHumanSightline(
  world: World,
  observer: HumanObserver,
  target: HumanTarget,
): HumanSightlineResult {
  const { shell, pps } = validateWorldShell(world);
  const obs = parseObserver(observer);
  const tgt = parseTarget(target);

  if (obs.gated) return { status: 'OBSERVER_NOT_OBSERVED', canSeeAny: false, parts: null };
  if (tgt.gated) return { status: 'TARGET_NOT_OBSERVED', canSeeAny: false, parts: null };

  checkPlacement([obs.eyeCam], shell, pps);

  const testPart = (pt: Vec3, verified: boolean): HumanPartState =>
    verified ? pointStatePrepared(obs.eyeCam, pt, shell, pps) : { state: 'TARGET_PART_UNVERIFIED', blockerId: null };

  const head = testPart(tgt.pts.head, tgt.headSeen);
  const torso = testPart(tgt.pts.torso, tgt.torsoSeen);
  const hands = tgt.pts.hands.map((h, i) => testPart(h, tgt.handsSeen ? tgt.handsSeen[i] : true));

  const canSeeAny =
    head.state === 'SEEN' || torso.state === 'SEEN' || hands.some((h) => h.state === 'SEEN');

  return { status: 'OK', canSeeAny, parts: { head, torso, hands } };
}
