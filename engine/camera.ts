import { EngineError, isFiniteNum, isVec3 } from './errors';
import type { Camera, Vec3 } from './types';

/** One tolerance for every boundary test (CON-CAM). */
export const EPS = 1e-9;
export const NEAR_PLANE = 0.05;
export const DEFAULT_MAX_RANGE = 20;

const RAD = Math.PI / 180;

/** Yaw into (-180, 180]. */
export function normaliseYaw(deg: number): number {
  const r = ((((deg + 180) % 360) + 360) % 360) - 180; // [-180, 180)
  return r === -180 ? 180 : r;
}

export function cameraBasis(cam: Pick<Camera, 'yawDeg' | 'pitchDeg'>): { forward: Vec3; right: Vec3; up: Vec3 } {
  const y = cam.yawDeg * RAD;
  const p = cam.pitchDeg * RAD;
  const sy = Math.sin(y), cy = Math.cos(y), sp = Math.sin(p), cp = Math.cos(p);
  return {
    forward: [-sy * cp, sp, -cy * cp],
    right: [cy, 0, -sy],
    up: [sy * sp, cp, cy * sp],
  };
}

function assertShape(cam: Camera): void {
  const c = cam as unknown as Record<string, unknown>;
  const bad =
    !c ||
    typeof c !== 'object' ||
    typeof c.id !== 'string' ||
    !isVec3(c.position) ||
    !isFiniteNum(c.yawDeg) ||
    !isFiniteNum(c.pitchDeg) ||
    (c.pitchDeg as number) < -90 - EPS ||
    (c.pitchDeg as number) > 90 + EPS ||
    !isFiniteNum(c.vFovDeg) ||
    (c.vFovDeg as number) <= 0 ||
    (c.vFovDeg as number) >= 180 ||
    !Number.isInteger(c.imageW) ||
    (c.imageW as number) <= 0 ||
    !Number.isInteger(c.imageH) ||
    (c.imageH as number) <= 0 ||
    (c.rollDeg !== undefined && !isFiniteNum(c.rollDeg)) ||
    (c.maxRange !== undefined && !(isFiniteNum(c.maxRange) && c.maxRange > 0));
  if (bad) throw new EngineError('CAMERA_INVALID', `camera ${String((c as { id?: unknown })?.id)}`);
}

function assertNoRoll(cam: Camera): void {
  if (cam.rollDeg !== undefined && Math.abs(cam.rollDeg) > EPS) {
    throw new EngineError('ROLL_UNSUPPORTED', `camera ${cam.id} rollDeg ${cam.rollDeg}`);
  }
}

/** Single camera: CAMERA_INVALID first, then ROLL_UNSUPPORTED. Returns a normalised copy. */
export function validateCamera(cam: Camera): Required<Camera> {
  assertShape(cam);
  assertNoRoll(cam);
  return {
    ...cam,
    position: [...cam.position] as Vec3,
    rollDeg: 0,
    yawDeg: normaliseYaw(cam.yawDeg),
    maxRange: cam.maxRange ?? DEFAULT_MAX_RANGE,
  };
}

/** List of cameras: all CAMERA_INVALID, then all ROLL_UNSUPPORTED, then CAMERA_DUPLICATE_ID. */
export function validateCameras(cams: Camera[]): Required<Camera>[] {
  if (!Array.isArray(cams)) throw new EngineError('CAMERA_INVALID', 'cameras is not a list');
  cams.forEach(assertShape);
  cams.forEach(assertNoRoll);
  const seen = new Set<string>();
  for (const c of cams) {
    if (seen.has(c.id)) throw new EngineError('CAMERA_DUPLICATE_ID', c.id);
    seen.add(c.id);
  }
  return cams.map((c) => validateCamera(c));
}

export interface Projection {
  /** Depth along forward. */
  d: number;
  xc: number;
  yc: number;
  inFrame: boolean;
  /** Pixel (origin top-left), null when d < 0.05. */
  pixel: [number, number] | null;
}

/** Project a world point. `cam` must already be valid (use validateCamera). */
export function project(cam: Camera, p: Vec3): Projection {
  const { forward, right, up } = cameraBasis({ yawDeg: normaliseYaw(cam.yawDeg), pitchDeg: cam.pitchDeg });
  const rx = p[0] - cam.position[0], ry = p[1] - cam.position[1], rz = p[2] - cam.position[2];
  const d = rx * forward[0] + ry * forward[1] + rz * forward[2];
  const xc = rx * right[0] + ry * right[1] + rz * right[2];
  const yc = rx * up[0] + ry * up[1] + rz * up[2];
  const tanHalf = Math.tan((cam.vFovDeg * RAD) / 2);
  const aspect = cam.imageW / cam.imageH;
  const inFrame =
    NEAR_PLANE <= d + EPS && Math.abs(xc) <= d * aspect * tanHalf + EPS && Math.abs(yc) <= d * tanHalf + EPS;
  let pixel: [number, number] | null = null;
  if (d + EPS >= NEAR_PLANE) {
    const f = cam.imageH / 2 / tanHalf;
    pixel = [cam.imageW / 2 + (f * xc) / d, cam.imageH / 2 - (f * yc) / d];
  }
  return { d, xc, yc, inFrame, pixel };
}

/** Validates the camera, then projects: `{d, xc, yc, u, v, inFrame}` (u, v null when d < 0.05). */
export function projectPoint(cam: Camera, p: Vec3): Omit<Projection, 'pixel'> & { u: number | null; v: number | null } {
  const { pixel, ...rest } = project(validateCamera(cam), p);
  return { ...rest, u: pixel ? pixel[0] : null, v: pixel ? pixel[1] : null };
}

export function isInFrame(cam: Camera, p: Vec3): boolean {
  return project(cam, p).inFrame;
}
