import { EPS, project, validateCameras } from './camera';
import { EngineError, isFiniteNum, isVec3 } from './errors';
import type {
  Box,
  Camera,
  FixedProxy,
  Keyframe,
  OrientedProxy,
  PointState,
  Proxy,
  ScenarioOccluder,
  ShellOccluder,
  Vec3,
} from './types';

const RAD = Math.PI / 180;

// ---------- proxies ----------

export interface PreparedProxy {
  id: string;
  min: Vec3;
  max: Vec3;
  /** null for a fixed box. */
  pivot: Vec3 | null;
  c: number;
  s: number;
}

export function isOriented(p: Proxy): p is OrientedProxy {
  return (p as OrientedProxy).localMin !== undefined;
}

const boxOk = (min: unknown, max: unknown): boolean =>
  isVec3(min) && isVec3(max) && min[0] < max[0] && min[1] < max[1] && min[2] < max[2];

export function validateShell(shell: Box): void {
  if (!shell || typeof shell !== 'object' || !boxOk(shell.min, shell.max)) throw new EngineError('SHELL_INVALID', 'shell box');
}

/**
 * Shape check of the proxy list (ids unique, also against `occluderIds`; boxes valid) and conversion to
 * the local-frame form.
 */
export function prepareProxies(proxies: Proxy[], occluderIds: Iterable<string> = []): PreparedProxy[] {
  if (!Array.isArray(proxies)) throw new EngineError('PROXY_INVALID', 'proxies is not a list');
  const ids = new Set<string>(occluderIds);
  return proxies.map((p) => {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || ids.has(p.id)) {
      throw new EngineError('PROXY_INVALID', `proxy ${p?.id}`);
    }
    ids.add(p.id);
    const raw = p as unknown as Record<string, unknown>;
    const hasFixed = raw.min !== undefined || raw.max !== undefined;
    const hasOriented = raw.localMin !== undefined || raw.localMax !== undefined || raw.pivot !== undefined;
    if (hasFixed && hasOriented) throw new EngineError('PROXY_INVALID', `proxy ${p.id}: both box forms`); // F21
    if (isOriented(p)) {
      if (!boxOk(p.localMin, p.localMax) || !isVec3(p.pivot) || !isFiniteNum(p.rotYDeg)) {
        throw new EngineError('PROXY_INVALID', `oriented proxy ${p.id}`);
      }
      const r = p.rotYDeg * RAD;
      return { id: p.id, min: p.localMin, max: p.localMax, pivot: p.pivot, c: Math.cos(r), s: Math.sin(r) };
    }
    const f = p as FixedProxy;
    if (!boxOk(f.min, f.max)) throw new EngineError('PROXY_INVALID', `proxy ${f.id}`);
    return { id: f.id, min: f.min, max: f.max, pivot: null, c: 1, s: 0 };
  });
}

function toLocal(pp: PreparedProxy, P: Vec3): Vec3 {
  if (!pp.pivot) return P;
  const dx = P[0] - pp.pivot[0], dy = P[1] - pp.pivot[1], dz = P[2] - pp.pivot[2];
  return [dx * pp.c - dz * pp.s, dy, dx * pp.s + dz * pp.c];
}

function strictlyInside(pp: PreparedProxy, P: Vec3): boolean {
  const L = toLocal(pp, P);
  for (let i = 0; i < 3; i++) if (!(L[i] > pp.min[i] + EPS && L[i] < pp.max[i] - EPS)) return false;
  return true;
}

/** Entry parameter t in [0,1) where segment C->Q enters the strict interior, or null. */
function segmentEntry(pp: PreparedProxy, C: Vec3, Q: Vec3): number | null {
  const a = toLocal(pp, C), b = toLocal(pp, Q);
  const len = Math.hypot(Q[0] - C[0], Q[1] - C[1], Q[2] - C[2]);
  let lo = 0, hi = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-12) {
      if (!(a[i] > pp.min[i] + EPS && a[i] < pp.max[i] - EPS)) return null;
      continue;
    }
    // Strict interior = the box shrunk by EPS on every side (F5).
    let t1 = (pp.min[i] + EPS - a[i]) / d, t2 = (pp.max[i] - EPS - a[i]) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > lo) lo = t1;
    if (t2 < hi) hi = t2;
    if (hi <= lo) return null;
  }
  return (hi - lo) * len > EPS ? lo : null;
}

// ---------- shape + placement checks ----------

export interface World {
  shell: Box;
  proxies: Proxy[];
}

export const inShell = (shell: Box, p: Vec3): boolean =>
  [0, 1, 2].every((i) => p[i] >= shell.min[i] - EPS && p[i] <= shell.max[i] + EPS);

export const insideAnyProxy = (pps: PreparedProxy[], P: Vec3): boolean => pps.some((pp) => strictlyInside(pp, P));

/** Placement errors (CON-VIS error order 2). Cameras already shape-valid. */
export function checkPlacement(cams: Camera[], shell: Box, pps: PreparedProxy[]): void {
  for (const c of cams) {
    if (!inShell(shell, c.position)) throw new EngineError('CAMERA_OUTSIDE_SHELL', c.id);
  }
  for (const c of cams) {
    if (pps.some((pp) => strictlyInside(pp, c.position))) throw new EngineError('CAMERA_INSIDE_OCCLUDER', c.id);
  }
}

/**
 * Full check for a set of cameras and proxies. Shape errors first (README order), then placement.
 * `moreShape` runs after the shape checks of this module and before placement (e.g. a subject check).
 */
export function validateWorld(
  cameras: Camera[],
  shell: Box,
  proxies: Proxy[],
  point?: Vec3,
  moreShape?: () => void,
): { cameras: Required<Camera>[]; pps: PreparedProxy[] } {
  validateShell(shell);
  const cams = validateCameras(cameras);
  const pps = prepareProxies(proxies);
  if (point !== undefined && !isVec3(point)) throw new EngineError('POINT_INVALID');
  moreShape?.();
  checkPlacement(cams, shell, pps);
  return { cameras: cams, pps };
}

// ---------- state of one point ----------

/** No validation. `cam` valid, `pps` prepared, camera placement already checked. */
export function pointStatePrepared(cam: Required<Camera>, P: Vec3, shell: Box, pps: PreparedProxy[]): PointState {
  if (!inShell(shell, P)) return { state: 'OUTSIDE_SHELL', blockerId: null };

  let inside: string | null = null;
  for (const pp of pps) if (strictlyInside(pp, P) && (inside === null || pp.id < inside)) inside = pp.id;
  if (inside !== null) return { state: 'INSIDE', blockerId: inside };

  const dist = Math.hypot(P[0] - cam.position[0], P[1] - cam.position[1], P[2] - cam.position[2]);
  if (!project(cam, P).inFrame || dist > cam.maxRange + EPS) return { state: 'OUT_OF_FRAME', blockerId: null };

  let bestT = Infinity;
  let bestId: string | null = null;
  for (const pp of pps) {
    const t = segmentEntry(pp, cam.position, P);
    if (t === null) continue;
    // Ties: entry parameters equal within EPS -> smallest id (F18).
    if (t < bestT - EPS) {
      bestT = t;
      bestId = pp.id;
    } else if (bestId !== null && Math.abs(t - bestT) <= EPS && pp.id < bestId) {
      bestT = Math.min(t, bestT);
      bestId = pp.id;
    }
  }
  if (bestId !== null) return { state: 'BLOCKED', blockerId: bestId };
  return { state: 'SEEN', blockerId: null };
}

function asWorld(a: Box | World, proxies?: Proxy[]): World {
  return 'shell' in a ? { shell: a.shell, proxies: a.proxies ?? [] } : { shell: a, proxies: proxies ?? [] };
}

/**
 * `pointState(world, camera, point)`. Also accepted: `pointState(camera, point, world)` and
 * `pointState(camera, point, shell, proxies)`.
 */
export function pointState(...args: unknown[]): PointState {
  let camera: Camera, point: Vec3, w: World;
  if (args[0] && typeof args[0] === 'object' && 'shell' in (args[0] as object)) {
    w = asWorld(args[0] as World);
    [, camera, point] = args as [unknown, Camera, Vec3];
  } else {
    [camera, point] = args as [Camera, Vec3];
    w = asWorld(args[2] as Box | World, args[3] as Proxy[] | undefined);
  }
  const { cameras, pps } = validateWorld([camera], w.shell, w.proxies, point);
  return pointStatePrepared(cameras[0], point, w.shell, pps);
}

/**
 * Camera ids that see the point, in code-point order. `seenBy(world, cameras, point)`.
 * Also accepted: `seenBy(point, cameras, world)` and `seenBy(point, cameras, shell, proxies)`.
 */
export function seenBy(...args: unknown[]): string[] {
  let point: Vec3, cameras: Camera[], w: World;
  if (Array.isArray(args[0])) {
    [point, cameras] = args as [Vec3, Camera[]];
    w = asWorld(args[2] as Box | World, args[3] as Proxy[] | undefined);
  } else {
    w = asWorld(args[0] as World);
    [, cameras, point] = args as [unknown, Camera[], Vec3];
  }
  const v = validateWorld(cameras, w.shell, w.proxies, point);
  return seenByPrepared(point, v.cameras, w.shell, v.pps);
}

export function seenByPrepared(point: Vec3, cams: Required<Camera>[], shell: Box, pps: PreparedProxy[]): string[] {
  return cams
    .filter((c) => pointStatePrepared(c, point, shell, pps).state === 'SEEN')
    .map((c) => c.id)
    .sort(cmp);
}

export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// ---------- movable occluders ----------

export function validateKeyframes(kfs: unknown, id: string): Keyframe[] {
  if (!Array.isArray(kfs) || kfs.length < 1) throw new EngineError('OCCLUDER_INVALID', `${id}: keyframes`);
  let prev = -Infinity;
  for (const k of kfs as Keyframe[]) {
    if (!k || !isFiniteNum(k.t) || !isFiniteNum(k.rotYDeg) || (k.pos !== undefined && !isVec3(k.pos)) || !(k.t > prev)) {
      throw new EngineError('OCCLUDER_INVALID', `${id}: keyframe`);
    }
    prev = k.t;
  }
  return kfs as Keyframe[];
}

/** Linear pose at engine time tMs, held before the first and after the last keyframe. */
export function poseAt(kfs: Keyframe[], tMs: number, fallbackPos: Vec3): { rotYDeg: number; pos: Vec3 } {
  const t = tMs / 1000;
  const posOf = (k: Keyframe): Vec3 => k.pos ?? fallbackPos;
  const first = kfs[0], last = kfs[kfs.length - 1];
  if (t <= first.t) return { rotYDeg: first.rotYDeg, pos: [...posOf(first)] as Vec3 };
  if (t >= last.t) return { rotYDeg: last.rotYDeg, pos: [...posOf(last)] as Vec3 };
  let i = 0;
  while (kfs[i + 1].t < t) i++;
  const a = kfs[i], b = kfs[i + 1];
  const u = (t - a.t) / (b.t - a.t);
  const pa = posOf(a), pb = posOf(b);
  return {
    rotYDeg: a.rotYDeg + u * (b.rotYDeg - a.rotYDeg),
    pos: [pa[0] + u * (pb[0] - pa[0]), pa[1] + u * (pb[1] - pa[1]), pa[2] + u * (pb[2] - pa[2])],
  };
}

/** Join rule checks. Shell shape + scenario motion by id. Throws OCCLUDER_INVALID. */
export function validateOccluders(shellOccs: ShellOccluder[], scenOccs: ScenarioOccluder[]): void {
  if (!Array.isArray(shellOccs) || !Array.isArray(scenOccs)) throw new EngineError('OCCLUDER_INVALID', 'occluders is not a list');
  const byId = new Map<string, ShellOccluder>();
  for (const s of shellOccs) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string') throw new EngineError('OCCLUDER_INVALID', 'shell occluder');
    byId.set(s.id, s);
  }
  for (const o of scenOccs) {
    if (!o || typeof o !== 'object' || !byId.has(o.id)) throw new EngineError('OCCLUDER_INVALID', `${o?.id}: no shell occluder`);
    if (o.interpolation !== undefined && o.interpolation !== 'linear') {
      throw new EngineError('OCCLUDER_INVALID', `${o.id}: interpolation ${o.interpolation}`);
    }
    validateKeyframes(o.keyframes, o.id);
    if (o.pivot !== undefined && !isVec3(o.pivot)) throw new EngineError('OCCLUDER_INVALID', `${o.id}: pivot`);
  }
  // F15: a pivot is needed wherever the pose falls back on the shell pivot.
  for (const s of shellOccs) {
    const scen = scenOccs.find((o) => o.id === s.id);
    const needsPivot = !scen || (scen.pivot === undefined && !scen.keyframes.every((k) => k.pos !== undefined));
    if (needsPivot && !isVec3(s.shellPivot ?? s.pivot)) throw new EngineError('OCCLUDER_INVALID', `${s.id}: no pivot`);
  }
}

/** One oriented proxy at time tMs. Scenario motion wins; without it the leaf is held at rotY 0 at the shell pivot. */
export function occluderProxy(shellOcc: ShellOccluder, scenOcc: ScenarioOccluder | undefined, tMs: number): OrientedProxy {
  if (!Number.isInteger(tMs)) throw new EngineError('OCCLUDER_INVALID', `tMs ${tMs} is not a finite integer`); // F17
  const shellPivot = (shellOcc.shellPivot ?? shellOcc.pivot) as Vec3;
  let rotYDeg = 0;
  let pivot: Vec3 = shellPivot;
  if (scenOcc) {
    const p = poseAt(scenOcc.keyframes, tMs, scenOcc.pivot ?? shellPivot);
    rotYDeg = p.rotYDeg;
    pivot = p.pos;
  }
  return { id: shellOcc.id, pivot, rotYDeg, localMin: shellOcc.localMin, localMax: shellOcc.localMax };
}
/** Pose of one occluder at tMs: `{rotYDeg, pos}` (pos is the pivot). Throws OCCLUDER_INVALID on a bad join. */
export function occluderPose(
  shellOcc: ShellOccluder,
  scenOcc: ScenarioOccluder | undefined,
  tMs: number,
): { rotYDeg: number; pos: Vec3 } {
  validateOccluders([shellOcc], scenOcc ? [scenOcc] : []);
  const p = occluderProxy(shellOcc, scenOcc, tMs);
  return { rotYDeg: p.rotYDeg, pos: p.pivot };
}

/** Alias of poseOccluders: every shell occluder posed at tMs. */
export const buildProxies = (shellOccs: ShellOccluder[], scenOccs: ScenarioOccluder[], tMs: number): OrientedProxy[] =>
  poseOccluders(shellOccs, scenOccs, tMs);

/** Validate, then pose every shell occluder at tMs. */
export function poseOccluders(shellOccs: ShellOccluder[], scenOccs: ScenarioOccluder[], tMs: number): OrientedProxy[] {
  validateOccluders(shellOccs, scenOccs);
  return shellOccs.map((s) =>
    occluderProxy(s, scenOccs.find((o) => o.id === s.id), tMs),
  );
}
