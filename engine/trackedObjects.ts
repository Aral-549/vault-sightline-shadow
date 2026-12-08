import { EPS, validateCameras } from './camera';
import { EngineError, isFiniteNum, isVec3 } from './errors';
import type {
  Box,
  Camera,
  Proxy,
  TrackedObject,
  TrackedObjectClusterGeometry,
  TrackedObjectFrame,
  Vec3,
} from './types';
import {
  checkPlacement,
  inShell,
  pointStatePrepared,
  prepareProxies,
  validateShell,
  type PreparedProxy,
} from './visibility';

export const DEFAULT_OBJECT_GAP_MS = 500;
export const MAX_CLUSTER_FLOATS = 6000;

export interface TrackedObjectPin {
  pos: Vec3;
  camId: string;
  tMs: number;
}

export interface TrackedObjectState {
  id: string;
  category: string;
  label: string;
  state: 'OBSERVED' | 'UNOBSERVED';
  observed: boolean;
  pos: Vec3 | null;
  size: Vec3;
  yawDeg: number;
  heldBySubjectId: string | null;
  seenByCams: string[];
  blockerId: string | null;
  pin: TrackedObjectPin | null;
  staticInScan: boolean;
  geometry: TrackedObjectClusterGeometry | null;
}

interface SampledPose {
  pos: Vec3;
  size: Vec3;
  yawDeg: number;
  heldBySubjectId: string | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerpVec3(a: Vec3, b: Vec3, u: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

function validateObjects(objs: TrackedObject[]): void {
  if (!Array.isArray(objs)) {
    throw new EngineError('SUBJECT_INVALID', 'trackedObjects is not a list');
  }
  const seenIds = new Set<string>();
  for (const obj of objs) {
    if (!obj || typeof obj !== 'object' || typeof obj.id !== 'string' || obj.id === '' || seenIds.has(obj.id)) {
      throw new EngineError('SUBJECT_INVALID', `trackedObject id ${String(obj?.id)}`);
    }
    seenIds.add(obj.id);
    if (typeof obj.category !== 'string' || obj.category.trim() === '') {
      throw new EngineError('SUBJECT_INVALID', `trackedObject ${obj.id}: category`);
    }
    if (obj.staticInScan !== undefined && typeof obj.staticInScan !== 'boolean') {
      throw new EngineError('SUBJECT_INVALID', `trackedObject ${obj.id}: staticInScan must be boolean`);
    }
    if (obj.geometry !== undefined) {
      const g = obj.geometry;
      if (
        !g ||
        typeof g !== 'object' ||
        g.kind !== 'cluster' ||
        !Array.isArray(g.pointsRel) ||
        g.pointsRel.length < 3 ||
        g.pointsRel.length > MAX_CLUSTER_FLOATS ||
        g.pointsRel.length % 3 !== 0 ||
        !g.pointsRel.every(isFiniteNum)
      ) {
        throw new EngineError('SUBJECT_INVALID', `trackedObject ${obj.id}: invalid cluster geometry`);
      }
    }
    if (!Array.isArray(obj.frames)) {
      throw new EngineError('SUBJECT_INVALID', `trackedObject ${obj.id}: frames`);
    }
    let prevMs = -Infinity;
    for (const f of obj.frames) {
      if (!f || typeof f !== 'object' || !isFiniteNum(f.t) || f.t < 0) {
        throw new EngineError('SAMPLES_INVALID', `trackedObject ${obj.id}: frame t`);
      }
      const fMs = Math.round(f.t * 1000);
      if (fMs <= prevMs) {
        throw new EngineError('SAMPLES_INVALID', `trackedObject ${obj.id}: non-increasing timestamp ${fMs}`);
      }
      prevMs = fMs;
      if (!isVec3(f.pos)) {
        throw new EngineError('SAMPLES_INVALID', `trackedObject ${obj.id}: pos`);
      }
      if (!isVec3(f.size) || f.size[0] <= 0 || f.size[1] <= 0 || f.size[2] <= 0) {
        throw new EngineError('SAMPLES_INVALID', `trackedObject ${obj.id}: size must be finite and > 0`);
      }
      if (f.yawDeg !== undefined && !isFiniteNum(f.yawDeg)) {
        throw new EngineError('SAMPLES_INVALID', `trackedObject ${obj.id}: yawDeg`);
      }
    }
  }
}

function testCenter(pos: Vec3, size: Vec3, shell: Box): Vec3 {
  return [
    pos[0],
    clamp(pos[1] + size[1] * 0.5, shell.min[1] + EPS, shell.max[1] - EPS),
    pos[2],
  ];
}

function sampleObjectPose(frames: TrackedObjectFrame[], tMs: number, maxGapMs: number): SampledPose | null {
  if (frames.length === 0) return null;
  let prevIdx = -1;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const fMs = Math.round(f.t * 1000);
    if (fMs === tMs) {
      return {
        pos: [...f.pos] as Vec3,
        size: [...f.size] as Vec3,
        yawDeg: f.yawDeg ?? 0,
        heldBySubjectId: f.heldBySubjectId ?? null,
      };
    }
    if (fMs < tMs) prevIdx = i;
    else break;
  }
  if (prevIdx < 0 || prevIdx + 1 >= frames.length) return null;
  const a = frames[prevIdx];
  const b = frames[prevIdx + 1];
  const aMs = Math.round(a.t * 1000);
  const bMs = Math.round(b.t * 1000);
  const span = bMs - aMs;
  if (span <= 0 || span > maxGapMs) return null;
  const u = (tMs - aMs) / span;
  return {
    pos: lerpVec3(a.pos, b.pos, u),
    size: lerpVec3(a.size, b.size, u),
    yawDeg: (a.yawDeg ?? 0) + ((b.yawDeg ?? 0) - (a.yawDeg ?? 0)) * u,
    heldBySubjectId: u < 0.5 ? (a.heldBySubjectId ?? null) : (b.heldBySubjectId ?? null),
  };
}

function checkPointAcrossCams(
  pt: Vec3,
  shell: Box,
  cams: ReturnType<typeof validateCameras>,
  pps: PreparedProxy[],
): { seenByCams: string[]; blockerId: string | null } {
  if (!inShell(shell, pt)) {
    return { seenByCams: [], blockerId: 'OUTSIDE_SHELL' };
  }
  const seenByCams: string[] = [];
  let blockerId: string | null = null;
  for (const cam of cams) {
    const res = pointStatePrepared(cam, pt, shell, pps);
    if (res.state === 'SEEN') {
      seenByCams.push(cam.id);
    } else if (!blockerId && (res.state === 'BLOCKED' || res.state === 'INSIDE')) {
      blockerId = res.blockerId;
    }
  }
  if (seenByCams.length === 0 && !blockerId) {
    blockerId = 'NO_COVERAGE';
  }
  return { seenByCams, blockerId };
}

/**
 * Evaluate visibility and last-seen pin for all open-vocabulary tracked objects at tMs.
 * Never fabricates ground-truth positions during CCTV occlusions or across gaps > maxGapMs.
 */
export function observeObjectsAt(
  world: { shell: Box; proxies: Proxy[] },
  cameras: Camera[],
  trackedObjects: TrackedObject[],
  tMs: number,
  maxGapMs = DEFAULT_OBJECT_GAP_MS,
): TrackedObjectState[] {
  validateShell(world.shell);
  const pps = prepareProxies(world.proxies ?? []);
  const cams = validateCameras(cameras ?? []);
  validateObjects(trackedObjects);
  if (!isFiniteNum(tMs) || tMs < 0) {
    throw new EngineError('SAMPLES_INVALID', 'tMs must be finite and >= 0');
  }
  if (!isFiniteNum(maxGapMs) || maxGapMs < 0) {
    throw new EngineError('SAMPLES_INVALID', 'maxGapMs must be finite and >= 0');
  }
  checkPlacement(cams, world.shell, pps);

  return trackedObjects.map((obj) => {
    const label = obj.label?.trim() || obj.category;
    const defaultSize: Vec3 = obj.frames[0]?.size ? ([...obj.frames[0].size] as Vec3) : [0.3, 0.3, 0.3];
    const staticInScan = obj.staticInScan ?? false;
    const geometry: TrackedObjectClusterGeometry | null = obj.geometry
      ? { kind: 'cluster', pointsRel: [...obj.geometry.pointsRel] }
      : null;
    const sampled = sampleObjectPose(obj.frames, tMs, maxGapMs);

    if (sampled && sampled.pos[1] >= world.shell.min[1] - 0.1 && sampled.pos[1] <= world.shell.max[1]) {
      const center = testCenter(sampled.pos, sampled.size, world.shell);
      const vis = checkPointAcrossCams(center, world.shell, cams, pps);
      if (vis.seenByCams.length > 0) {
        return {
          id: obj.id,
          category: obj.category,
          label,
          state: 'OBSERVED',
          observed: true,
          pos: sampled.pos,
          size: sampled.size,
          yawDeg: sampled.yawDeg,
          heldBySubjectId: sampled.heldBySubjectId,
          seenByCams: vis.seenByCams,
          blockerId: null,
          pin: null,
          staticInScan,
          geometry,
        };
      }
      const pin = latestPinBefore(obj.frames, tMs, world.shell, cams, pps);
      return {
        id: obj.id,
        category: obj.category,
        label,
        state: 'UNOBSERVED',
        observed: false,
        pos: null,
        size: sampled.size,
        yawDeg: 0,
        heldBySubjectId: null,
        seenByCams: [],
        blockerId: vis.blockerId,
        pin,
        staticInScan,
        geometry,
      };
    }

    const pin = latestPinBefore(obj.frames, tMs, world.shell, cams, pps);
    return {
      id: obj.id,
      category: obj.category,
      label,
      state: 'UNOBSERVED',
      observed: false,
      pos: null,
      size: defaultSize,
      yawDeg: 0,
      heldBySubjectId: null,
      seenByCams: [],
      blockerId: sampled ? 'OUTSIDE_SHELL' : 'NO_COVERAGE',
      pin,
      staticInScan,
      geometry,
    };
  });
}

function latestPinBefore(
  frames: TrackedObjectFrame[],
  tMs: number,
  shell: Box,
  cams: ReturnType<typeof validateCameras>,
  pps: PreparedProxy[],
): TrackedObjectPin | null {
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    const fMs = Math.round(f.t * 1000);
    if (fMs > tMs) continue;
    if (f.pos[1] < shell.min[1] - 0.1 || f.pos[1] > shell.max[1]) continue;
    const center = testCenter(f.pos, f.size, shell);
    const vis = checkPointAcrossCams(center, shell, cams, pps);
    if (vis.seenByCams.length > 0) {
      return { pos: [...f.pos] as Vec3, camId: vis.seenByCams[0], tMs: fMs };
    }
  }
  return null;
}
