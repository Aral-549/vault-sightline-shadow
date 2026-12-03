import { EPS, cameraBasis, normaliseYaw } from './camera';
import { EngineError, isFiniteNum, isVec3 } from './errors';
import type { Vec3 } from './types';

export const PEEL_ANGLE_DEG = 22;
export const PEEL_MS = 350;
export const RETURN_MS = 300;

const RAD = Math.PI / 180;

export interface PeelPose {
  position: Vec3;
  yawDeg: number;
  pitchDeg: number;
}

export interface PeelConfig {
  lockedPose: PeelPose;
  pivot: Vec3;
  reducedMotion: boolean;
}

export type PeelName = 'LOCKED' | 'PEELING' | 'FREE' | 'RETURNING';
export type PeelAction = 'PREVENT_DEFAULT' | 'PAUSE_VIDEO' | 'RESUME_VIDEO' | 'ORBIT_ON' | 'ORBIT_OFF';

export interface PeelState {
  name: PeelName;
  startMs: number | null;
  startPose: PeelPose | null;
  wasPlaying: boolean;
  freePose: PeelPose | null;
  /** Own copy of the config. It travels with the state so step(state, event) stays pure and the state is plain data. */
  config: PeelConfig;
}

export type PeelEvent =
  | { type: 'contextmenu'; tMs: number; wasPlaying: boolean }
  | { type: 'escape'; tMs: number }
  | { type: 'returnButton'; tMs: number }
  | { type: 'tick'; tMs: number }
  | { type: 'orbitEnd'; pose: PeelPose };

export interface PeelResult {
  state: PeelState;
  pose: PeelPose;
  actions: PeelAction[];
}

const ease = (u: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, u)), 3);
const copyPose = (p: PeelPose): PeelPose => ({ position: [...p.position] as Vec3, yawDeg: p.yawDeg, pitchDeg: p.pitchDeg });

const copyConfig = (c: PeelConfig): PeelConfig => ({
  lockedPose: copyPose(c.lockedPose),
  pivot: [...c.pivot] as Vec3,
  reducedMotion: c.reducedMotion,
});

/** Plain data only (F14): own enumerable fields, no hidden fields, no undefined, nothing shared with the caller. */
function make(
  config: PeelConfig,
  s: { name: PeelName; startMs: number | null; startPose: PeelPose | null; wasPlaying: boolean; freePose: PeelPose | null },
): PeelState {
  return {
    name: s.name,
    startMs: s.startMs,
    startPose: s.startPose ? copyPose(s.startPose) : null,
    wasPlaying: s.wasPlaying,
    freePose: s.freePose ? copyPose(s.freePose) : null,
    config: copyConfig(config),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** F13. Shape of a pose: position 3 finite numbers, finite yaw and pitch. */
const poseOk = (p: unknown): boolean =>
  isObj(p) && isVec3(p.position) && isFiniteNum(p.yawDeg) && isFiniteNum(p.pitchDeg);

export function createPeel(config: PeelConfig): PeelState {
  const c = config as unknown;
  if (
    !isObj(c) ||
    !poseOk(c.lockedPose) ||
    Math.abs((c.lockedPose as PeelPose).pitchDeg) > 90 + EPS ||
    !isVec3(c.pivot) ||
    typeof c.reducedMotion !== 'boolean'
  ) {
    throw new EngineError('PEEL_CONFIG_INVALID', 'config shape');
  }
  const lp = config.lockedPose;
  const { forward } = cameraBasis({ yawDeg: normaliseYaw(lp.yawDeg), pitchDeg: lp.pitchDeg });
  const dir = [0, 1, 2].map((i) => config.pivot[i] - lp.position[i]);
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (len === 0) throw new EngineError('PIVOT_OFF_AXIS', 'pivot equals camera position');
  const dot = dir[0] * forward[0] + dir[1] * forward[1] + dir[2] * forward[2];
  if (dot <= 0) throw new EngineError('PIVOT_OFF_AXIS', 'pivot behind the camera');
  const cross = Math.hypot(
    dir[1] * forward[2] - dir[2] * forward[1],
    dir[2] * forward[0] - dir[0] * forward[2],
    dir[0] * forward[1] - dir[1] * forward[0],
  );
  const angleDeg = Math.atan2(cross, dot) / RAD;
  if (angleDeg > 1 + EPS) throw new EngineError('PIVOT_OFF_AXIS', `${angleDeg} degrees off axis`);
  return make(config, { name: 'LOCKED', startMs: null, startPose: null, wasPlaying: false, freePose: null });
}

/** F13. Runs in every state, before the state is touched. */
function checkEvent(event: unknown): void {
  const bad = (m: string): never => {
    throw new EngineError('PEEL_EVENT_INVALID', m);
  };
  if (!isObj(event)) return bad('event is not an object');
  const type = event.type;
  if (type === 'orbitEnd') {
    if (!poseOk(event.pose)) bad('orbitEnd pose');
    return;
  }
  if (type !== 'contextmenu' && type !== 'escape' && type !== 'returnButton' && type !== 'tick') bad(`type ${String(type)}`);
  if (!Number.isInteger(event.tMs)) bad('tMs must be a finite integer');
  if (type === 'contextmenu' && typeof event.wasPlaying !== 'boolean') bad('wasPlaying');
}
/** Locked pose turned about the vertical axis through the pivot by `aDeg`. */
function peelPose(c: PeelConfig, aDeg: number): PeelPose {
  const a = aDeg * RAD, ca = Math.cos(a), sa = Math.sin(a);
  const lp = c.lockedPose;
  const rx = lp.position[0] - c.pivot[0], rz = lp.position[2] - c.pivot[2];
  return {
    position: [c.pivot[0] + rx * ca + rz * sa, lp.position[1], c.pivot[2] - rx * sa + rz * ca],
    yawDeg: normaliseYaw(lp.yawDeg + aDeg),
    pitchDeg: lp.pitchDeg,
  };
}

function returnPose(c: PeelConfig, from: PeelPose, elapsed: number): PeelPose {
  const w = ease(elapsed / RETURN_MS);
  const L = c.lockedPose;
  const turn = normaliseYaw(L.yawDeg - from.yawDeg);
  return {
    position: [0, 1, 2].map((i) => from.position[i] + w * (L.position[i] - from.position[i])) as Vec3,
    yawDeg: normaliseYaw(from.yawDeg + w * turn),
    pitchDeg: from.pitchDeg + w * (L.pitchDeg - from.pitchDeg),
  };
}

/** Pose of a state at time tMs. */
function poseOf(s: PeelState, tMs: number): PeelPose {
  const c = s.config;
  const elapsed = Math.max(0, tMs - (s.startMs ?? tMs));
  switch (s.name) {
    case 'LOCKED':
      return copyPose(c.lockedPose);
    case 'PEELING':
      return peelPose(c, PEEL_ANGLE_DEG * ease(elapsed / PEEL_MS));
    case 'FREE':
      return copyPose(s.freePose ?? peelPose(c, PEEL_ANGLE_DEG));
    case 'RETURNING':
      return returnPose(c, s.startPose as PeelPose, elapsed);
  }
}

/** Pure. Applies the time rule first (as a tick), then the event. */
export function step(state: PeelState, event: PeelEvent): PeelResult {
  if (
    typeof state !== 'object' || state === null ||
    !['LOCKED', 'PEELING', 'FREE', 'RETURNING'].includes(state.name) ||
    typeof state.config !== 'object' || state.config === null
  ) {
    throw new EngineError('PEEL_CONFIG_INVALID', 'state missing or not a state');
  }
  checkEvent(event);
  const c = state.config;
  const actions: PeelAction[] = [];
  let s = state;

  if (event.type !== 'orbitEnd') {
    const elapsed = Math.max(0, event.tMs - (s.startMs ?? event.tMs));
    if (s.name === 'PEELING' && elapsed >= PEEL_MS) {
      const end = peelPose(c, PEEL_ANGLE_DEG);
      s = make(c, { ...s, name: 'FREE', freePose: end });
      actions.push('ORBIT_ON');
    } else if (s.name === 'RETURNING' && elapsed >= RETURN_MS) {
      s = make(c, { name: 'LOCKED', startMs: null, startPose: null, wasPlaying: s.wasPlaying, freePose: null });
      if (s.wasPlaying) actions.push('RESUME_VIDEO');
    }
  }

  const done = (next: PeelState, tMs: number): PeelResult => ({ state: next, pose: poseOf(next, tMs), actions });

  if (event.type === 'orbitEnd') {
    if (s.name === 'FREE') {
      const next = make(c, { ...s, freePose: copyPose(event.pose) });
      return { state: next, pose: copyPose(event.pose), actions };
    }
    // Ignored. shortcut: no clock on orbitEnd, so a PEELING/RETURNING pose is reported at elapsed 0.
    return { state: s, pose: poseOf(s, s.startMs ?? 0), actions };
  }

  const t = event.tMs;
  switch (event.type) {
    case 'tick':
      return done(s, t);

    case 'contextmenu':
      if (s.name === 'LOCKED') {
        actions.push('PREVENT_DEFAULT', 'PAUSE_VIDEO');
        if (c.reducedMotion) {
          actions.push('ORBIT_ON');
          const end = peelPose(c, PEEL_ANGLE_DEG);
          return done(make(c, { name: 'FREE', startMs: t, startPose: null, wasPlaying: event.wasPlaying, freePose: end }), t);
        }
        return done(
          make(c, { name: 'PEELING', startMs: t, startPose: copyPose(c.lockedPose), wasPlaying: event.wasPlaying, freePose: null }),
          t,
        );
      }
      actions.push('PREVENT_DEFAULT');
      return done(s, t);

    case 'escape':
    case 'returnButton':
      if (s.name === 'PEELING') {
        return done(make(c, { ...s, name: 'RETURNING', startMs: t, startPose: poseOf(s, t) }), t);
      }
      if (s.name === 'FREE') {
        actions.push('ORBIT_OFF');
        if (c.reducedMotion) {
          if (s.wasPlaying) actions.push('RESUME_VIDEO');
          return done(
            make(c, { name: 'LOCKED', startMs: null, startPose: null, wasPlaying: s.wasPlaying, freePose: null }),
            t,
          );
        }
        return done(make(c, { ...s, name: 'RETURNING', startMs: t, startPose: copyPose(s.freePose as PeelPose) }), t);
      }
      return done(s, t); // LOCKED and RETURNING ignore it
  }
}
