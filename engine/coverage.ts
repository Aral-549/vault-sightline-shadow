import { EPS, validateCameras } from './camera';
import { EngineError, isFiniteNum } from './errors';
import {
  insideAnyProxy,
  pointStatePrepared,
  validateShell,
  prepareProxies,
  checkPlacement,
  type PreparedProxy,
} from './visibility';
import type { Box, Camera, FloorRect, Proxy, Vec3 } from './types';

export const CELL = 0.25;
export const CELL_AREA = CELL * CELL;
export const FLOOR_Y = 0.05;
export const HAND_Y = 1.05;

export interface HeightCoverage {
  gridPoints: number;
  excludedHole: number;
  excludedSolid: number;
  total: number;
  seen: number;
  visiblePct: number;
  mutualBlindPct: number;
  mutualBlindAreaM2: number;
}

export interface CoverageResult {
  floor: HeightCoverage;
  hand: HeightCoverage;
}

export interface CoverageInput {
  shell: Box;
  proxies?: Proxy[];
  cameras?: Camera[];
  floorRect?: FloorRect;
  /** Raw walkableFloor.outer polygon, used when floorRect is not given. */
  floorOuter?: number[][];
  holes?: number[][];
}

const roundHalfUp = (v: number, k: number): number => {
  const r = Math.floor(v * k + 0.5) / k;
  return r === 0 ? 0 : r;
};

/** Pure summary step (CON-COV case 21). */
export function summarise(seen: number, total: number): Pick<HeightCoverage, 'visiblePct' | 'mutualBlindPct' | 'mutualBlindAreaM2'> {
  if (total === 0) throw new EngineError('GRID_EMPTY', 'total is 0'); // checked first (F10)
  if (!Number.isInteger(total) || total < 0) throw new EngineError('SUMMARY_INVALID', 'total');
  if (!Number.isInteger(seen) || seen < 0 || seen > total) throw new EngineError('SUMMARY_INVALID', 'seen');
  const visible = (100 * seen) / total;
  return {
    visiblePct: roundHalfUp(visible, 10),
    mutualBlindPct: roundHalfUp(100 - visible, 10),
    mutualBlindAreaM2: roundHalfUp((total - seen) * CELL_AREA, 100),
  };
}

/**
 * walkableFloor.outer (four corners of an axis-aligned rectangle, either winding) to a FloorRect.
 * Every one of the 4 edges, the closing one included, must be parallel to an axis and longer than EPS (F11).
 */
export function floorRectFromOuter(outer: number[][]): FloorRect {
  const ok =
    Array.isArray(outer) &&
    outer.length === 4 &&
    outer.every((p) => Array.isArray(p) && p.length === 2 && p.every(isFiniteNum));
  if (!ok) throw new EngineError('FLOOR_NOT_RECT', 'need 4 corners');
  for (let i = 0; i < 4; i++) {
    const a = outer[i], b = outer[(i + 1) % 4];
    const dx = Math.abs(b[0] - a[0]), dz = Math.abs(b[1] - a[1]);
    const axisParallel = (dx <= EPS && dz > EPS) || (dz <= EPS && dx > EPS);
    if (!axisParallel) throw new EngineError('FLOOR_NOT_RECT', `edge ${i} is not axis-parallel`);
  }
  const xs = [...new Set(outer.map((p) => p[0]))];
  const zs = [...new Set(outer.map((p) => p[1]))];
  const corners = new Set(outer.map((p) => `${p[0]},${p[1]}`));
  if (xs.length !== 2 || zs.length !== 2 || corners.size !== 4) throw new EngineError('FLOOR_NOT_RECT');
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

/** F4: a list of [xmin, zmin, xmax, zmax], 4 finite numbers each, min <= max. */
function validateHoles(holes: unknown): number[][] {
  if (!Array.isArray(holes)) throw new EngineError('HOLE_INVALID', 'holes is not a list');
  for (const h of holes) {
    if (!Array.isArray(h) || h.length !== 4 || !h.every(isFiniteNum) || h[0] > h[2] || h[1] > h[3]) {
      throw new EngineError('HOLE_INVALID', JSON.stringify(h));
    }
  }
  return holes as number[][];
}
function axis(min: number, max: number): number[] {
  const out: number[] = [];
  for (let i = 0; ; i++) {
    const v = min + 0.125 + 0.25 * i;
    if (!(v <= max + EPS)) break;
    out.push(v);
  }
  return out;
}

/**
 * CON-COV. Cameras, proxies and holes are for the instant asked.
 * `computeCoverage(input)` or `computeCoverage(world, cameras, floorRect, holes)`.
 */
export function computeCoverage(input: CoverageInput, cameras?: Camera[], floorRect?: FloorRect, holeList?: number[][]): CoverageResult {
  if (cameras !== undefined) input = { ...input, cameras, floorRect, holes: holeList };
  const { shell } = input;
  validateShell(shell);
  const cams = validateCameras(input.cameras ?? []);
  const pps: PreparedProxy[] = prepareProxies(input.proxies ?? []);
  const rect = input.floorRect ?? floorRectFromOuter(input.floorOuter as number[][]);
  if (
    ![rect.minX, rect.maxX, rect.minZ, rect.maxZ].every(isFiniteNum) ||
    !(rect.minX < rect.maxX && rect.minZ < rect.maxZ)
  ) {
    throw new EngineError('FLOOR_NOT_RECT', 'floorRect min/max');
  }
  const holes = validateHoles(input.holes ?? []);
  checkPlacement(cams, shell, pps);
  if (
    !(
      rect.minX >= shell.min[0] - EPS &&
      rect.maxX <= shell.max[0] + EPS &&
      rect.minZ >= shell.min[2] - EPS &&
      rect.maxZ <= shell.max[2] + EPS
    )
  ) {
    throw new EngineError('FLOOR_RECT_OUTSIDE_SHELL');
  }
  // F9: both planes must lie inside the shell, whatever the cameras.
  for (const y of [FLOOR_Y, HAND_Y]) {
    if (!(y >= shell.min[1] - EPS && y <= shell.max[1] + EPS)) throw new EngineError('HEIGHT_OUTSIDE_SHELL', ('y = ' + y));
  }
  const xs = axis(rect.minX, rect.maxX);
  const zs = axis(rect.minZ, rect.maxZ);

  const run = (y: number): HeightCoverage => {
    let excludedHole = 0, excludedSolid = 0, seen = 0;
    for (const x of xs) {
      for (const z of zs) {
        if (holes.some((h) => x >= h[0] - EPS && x <= h[2] + EPS && z >= h[1] - EPS && z <= h[3] + EPS)) {
          excludedHole++;
          continue;
        }
        const p: Vec3 = [x, y, z];
        if (insideAnyProxy(pps, p)) excludedSolid++;
        else if (cams.some((c) => pointStatePrepared(c, p, shell, pps).state === 'SEEN')) seen++;
      }
    }
    const gridPoints = xs.length * zs.length;
    const total = gridPoints - excludedHole - excludedSolid;
    return { gridPoints, excludedHole, excludedSolid, total, seen, ...(total > 0 ? summarise(seen, total) : emptyPct()) };
  };

  const floor = run(FLOOR_Y);
  const hand = run(HAND_Y);
  if (floor.total === 0 || hand.total === 0) throw new EngineError('GRID_EMPTY', 'no walkable point left');
  return { floor, hand };
}

const emptyPct = () => ({ visiblePct: 0, mutualBlindPct: 0, mutualBlindAreaM2: 0 });
