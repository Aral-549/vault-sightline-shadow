// Shared helpers for the golden tests. Not a test file.
//
// ASSUMED ENGINE API (the contracts name some functions, not all signatures).
// Everything the tests need from engine/ is read through this file, so a rename is a one-file change.
//   Named in the contracts: pointState, seenBy, detectEvents, summarise, checkScale, createPeel, step,
//                           runScenario, loadScene, loadScenario.
//   Assumed by the test writer (flagged in reports/golden-derivations.md):
//     cameraBasis(cam) -> {forward,right,up}
//     projectPoint(cam, p) -> {d, xc, yc, u, v, inFrame}   (u, v are null when d < 0.05)
//     validateCamera(cam)                                   (throws)
//     pointState(scene, cam, point, opts?) -> {state, blockerId}   scene = {shell, proxies}
//     seenBy(scene, cams, point) -> string[]
//     occluderPose(shellOccluder, scenarioOccluder | undefined, tMs) -> {rotYDeg, pos}
//     buildProxies(scene.shell occluders, scenario occluders, tMs) -> proxies   (throws OCCLUDER_INVALID)
//     observe(scene, cams, frame) -> CON-OBS output
//     pinPositions(series[{observed, floorPos}]) -> (pos|null)[]
//     computeCoverage(scene, cams, floorRect, holes) -> {floor, hand}, each
//        {gridPoints, excludedHole, excludedSolid, total, seen, visiblePct, mutualBlindPct, mutualBlindAreaM2}
// Errors are thrown objects with a string `code` field.
import { expect } from "vitest";
import * as engine from "../../engine";

export const E: any = engine;

export function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err: any) {
    return err?.code ?? `NO_CODE:${String(err?.message ?? err)}`;
  }
  return undefined;
}

/** Expect fn to throw an engine error with exactly this code. */
export function expectCode(fn: () => unknown, code: string): void {
  expect(codeOf(fn)).toBe(code);
}

export function expectNoThrow(fn: () => unknown): void {
  expect(codeOf(fn)).toBeUndefined();
}

export type V3 = [number, number, number];

export function near(actual: number, expected: number, digits: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.5 * Math.pow(10, -digits));
}

export function nearVec(actual: ArrayLike<number>, expected: V3, digits: number): void {
  expect(actual.length).toBe(3);
  for (let i = 0; i < 3; i++) near(actual[i], expected[i], digits);
}

export const deg = (d: number) => (d * Math.PI) / 180;

// ---- the CON-VIS test room ----
export const cam = (
  id: string,
  position: V3,
  yawDeg: number,
  pitchDeg: number,
  vFovDeg: number,
  imageW: number,
  imageH: number,
  extra: Record<string, unknown> = {},
) => ({ id, position, yawDeg, pitchDeg, rollDeg: 0, vFovDeg, imageW, imageH, ...extra });

export const SHELL = { min: [0, 0, 0] as V3, max: [4, 2.5, 3] as V3 };
export const CAB = { id: "cab", min: [1.5, 0, 0.9] as V3, max: [2.5, 1.2, 1.1] as V3 };
export const CAB2 = { id: "cab2", min: [2.5, 0, 0.9] as V3, max: [3.0, 1.2, 1.1] as V3 };
export const leaf = (rotYDeg: number) => ({
  id: "leaf",
  pivot: [2, 0, 1.5] as V3,
  rotYDeg,
  localMin: [0, 0, -0.03] as V3,
  localMax: [0.55, 2, 0] as V3,
});
export const room = (...proxies: unknown[]) => ({ shell: SHELL, proxies });

export const camA = () => cam("A", [2, 2, 0], 180, 0, 90, 1000, 1000);
export const camB = () => cam("B", [2, 2, 3], 0, -45, 90, 1000, 1000);
export const camE = () => cam("E", [2.5, 2, 0], 180, 0, 90, 1000, 1000);
export const camD = () => cam("D", [0.2, 0.6, 1.0], -90, 0, 90, 1000, 1000);
