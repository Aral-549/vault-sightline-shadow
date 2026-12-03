// Tests contracts/coverage-grid.md (CON-COV). Frozen: add cases, never edit or delete one.
// Counts for the A / B cases come from the contract's column table and were re-derived in _derive/derive.py.
import { describe, expect, test } from "vitest";
import { E, cam, expectCode, type V3 } from "./_api";

const SCREEN = { id: "screen", min: [1.0, 0, 0] as V3, max: [1.1, 1.5, 1.0] as V3 };
const roomA = (...proxies: unknown[]) => ({ shell: { min: [0, 0, 0] as V3, max: [2, 2.5, 1] as V3 }, proxies });
const RECT_A = { minX: 0, maxX: 2, minZ: 0, maxZ: 1 };
const camA = (id = "A") => cam(id, [0.5, 2, 0.5], 0, -90, 120, 1000, 1000);
const camB = () => cam("B", [1.5, 2, 0.5], 0, -90, 120, 1000, 1000);

const roomS = (...proxies: unknown[]) => ({ shell: { min: [0, 0, 0] as V3, max: [1, 2.5, 1] as V3 }, proxies });
const RECT_1 = { minX: 0, maxX: 1, minZ: 0, maxZ: 1 };

function expectHeight(h: any, total: number, seen: number, vis: number, blind: number, area: number) {
  expect(h.total).toBe(total);
  expect(h.seen).toBe(seen);
  expect(h.visiblePct).toBeCloseTo(vis, 9);
  expect(h.mutualBlindPct).toBeCloseTo(blind, 9);
  expect(h.mutualBlindAreaM2).toBeCloseTo(area, 9);
}
const cover = (scene: any, cams: unknown[], rect: unknown, holes: number[][] = []) =>
  E.computeCoverage(scene, cams, rect, holes);

describe("CON-COV cameras and screen", () => {
  test("CON-COV #1 no cameras", () => {
    const r = cover(roomA(SCREEN), [], RECT_A);
    expectHeight(r.floor, 32, 0, 0.0, 100.0, 2.0);
    expectHeight(r.hand, 32, 0, 0.0, 100.0, 2.0);
  });
  test("CON-COV #2 camera A", () => {
    const r = cover(roomA(SCREEN), [camA()], RECT_A);
    expectHeight(r.floor, 32, 16, 50.0, 50.0, 1.0);
    expectHeight(r.hand, 32, 20, 62.5, 37.5, 0.75);
  });
  test("CON-COV #3 camera B", () => {
    const r = cover(roomA(SCREEN), [camB()], RECT_A);
    expectHeight(r.floor, 32, 16, 50.0, 50.0, 1.0);
    expectHeight(r.hand, 32, 24, 75.0, 25.0, 0.5);
  });
  test("CON-COV #4 cameras A and B", () => {
    const r = cover(roomA(SCREEN), [camA(), camB()], RECT_A);
    expectHeight(r.floor, 32, 32, 100.0, 0.0, 0.0);
    expectHeight(r.hand, 32, 32, 100.0, 0.0, 0.0);
  });
  test("CON-COV #5 same camera twice", () => {
    const r = cover(roomA(SCREEN), [camA("A"), camA("A2")], RECT_A);
    expectHeight(r.floor, 32, 16, 50.0, 50.0, 1.0);
    expectHeight(r.hand, 32, 20, 62.5, 37.5, 0.75);
  });
});

describe("CON-COV solid points and holes", () => {
  const box = (maxY: number) => ({ id: "box", min: [0, 0, 0] as V3, max: [0.5, maxY, 0.5] as V3 });
  test("CON-COV #6 proxy box", () => {
    const r = cover(roomS(box(1.2)), [], RECT_1);
    for (const h of [r.floor, r.hand]) {
      expect(h.excludedSolid).toBe(4);
      expectHeight(h, 12, 0, 0.0, 100.0, 0.75);
    }
  });
  test("CON-COV #7 box max y 1.0: only the floor is affected", () => {
    const r = cover(roomS(box(1.0)), [], RECT_1);
    expect(r.floor.excludedSolid).toBe(4);
    expectHeight(r.floor, 12, 0, 0.0, 100.0, 0.75);
    expect(r.hand.excludedSolid).toBe(0);
    expectHeight(r.hand, 16, 0, 0.0, 100.0, 1.0);
  });
  test("CON-COV #8 hole", () => {
    const r = cover(roomS(), [], RECT_1, [[0, 0, 0.5, 0.5]]);
    for (const h of [r.floor, r.hand]) {
      expect(h.excludedHole).toBe(4);
      expectHeight(h, 12, 0, 0.0, 100.0, 0.75);
    }
  });
  test("CON-COV #9 hole edge counts as inside", () => {
    const r = cover(roomS(), [], RECT_1, [[0, 0, 0.375, 0.375]]);
    for (const h of [r.floor, r.hand]) {
      expect(h.excludedHole).toBe(4);
      expect(h.total).toBe(12);
    }
  });
  test("CON-COV #10 hole between centres", () => {
    const r = cover(roomS(), [], RECT_1, [[0.4, 0.4, 0.6, 0.6]]);
    for (const h of [r.floor, r.hand]) {
      expect(h.excludedHole).toBe(0);
      expect(h.total).toBe(16);
    }
  });
  test("CON-COV #11 hole and proxy on the same points count once, as hole", () => {
    const r = cover(roomS(box(1.2)), [], RECT_1, [[0, 0, 0.5, 0.5]]);
    for (const h of [r.floor, r.hand]) {
      expect(h.excludedHole).toBe(4);
      expect(h.excludedSolid).toBe(0);
      expect(h.total).toBe(12);
    }
  });
});

describe("CON-COV grid size", () => {
  const wide = { shell: { min: [0, 0, 0] as V3, max: [2, 2.5, 1] as V3 }, proxies: [] as unknown[] };
  test("CON-COV #12 rectangle 0..1.1 by 0..0.6", () => {
    const r = cover(wide, [], { minX: 0, maxX: 1.1, minZ: 0, maxZ: 0.6 });
    expect(r.floor.gridPoints).toBe(8);
    expect(r.hand.gridPoints).toBe(8);
    expectHeight(r.floor, 8, 0, 0.0, 100.0, 0.5);
  });
  test("CON-COV #13 rectangle 0..0.2 by 0..1", () => {
    const r = cover(wide, [], { minX: 0, maxX: 0.2, minZ: 0, maxZ: 1 });
    expect(r.floor.gridPoints).toBe(4);
    expect(r.hand.gridPoints).toBe(4);
  });
});

describe("CON-COV errors", () => {
  test("CON-COV #14 no x centre", () => {
    expectCode(() => cover(roomS(), [], { minX: 0, maxX: 0.1, minZ: 0, maxZ: 1 }), "GRID_EMPTY");
  });
  test("CON-COV #15 floor all solid, hand height not: still GRID_EMPTY", () => {
    expectCode(() => cover(roomS({ id: "slab", min: [0, 0, 0], max: [1, 1.0, 1] }), [], RECT_1), "GRID_EMPTY");
  });
  test("CON-COV #16 triangle floor", () => {
    const json = {
      shell: { min: [0, 0, 0], max: [1, 2.5, 1] }, furniture: [], occluders: [], cameras: [],
      walkableFloor: { outer: [[0, 0], [1, 0], [0, 1]], holesRectXZ: [] },
      pointsTransform: { scale: 1.0, scaleRef: { factorApplied: 1.0, basis: "GUESS" } },
    };
    expectCode(() => {
      const sc = E.loadScene(json);
      return cover(sc, [], sc.floorRect, sc.holes);
    }, "FLOOR_NOT_RECT");
  });
  test("CON-COV #17 floor rectangle outside the shell", () => {
    expectCode(() => cover(roomS(), [], { minX: 0, maxX: 2, minZ: 0, maxZ: 2 }), "FLOOR_RECT_OUTSIDE_SHELL");
  });
  test("CON-COV #18 camera outside the shell", () => {
    const outside = cam("A", [0.5, 3, 0.5], 0, -90, 120, 1000, 1000);
    expectCode(() => cover(roomA(SCREEN), [outside], RECT_A), "CAMERA_OUTSIDE_SHELL");
  });
  test("CON-COV #19 camera strictly inside the screen", () => {
    const inside = cam("A", [1.05, 0.5, 0.5], 0, -90, 120, 1000, 1000);
    expectCode(() => cover(roomA(SCREEN), [inside], RECT_A), "CAMERA_INSIDE_OCCLUDER");
  });
  test("CON-COV #20 every point in a hole", () => {
    expectCode(() => cover(roomS(), [], RECT_1, [[0, 0, 1, 1]]), "GRID_EMPTY");
  });
  test("CON-COV #21 rounding, half up", () => {
    const r = E.summarise(1, 3);
    expect(r.visiblePct).toBeCloseTo(33.3, 9);
    expect(r.mutualBlindPct).toBeCloseTo(66.7, 9);
    expect(r.mutualBlindAreaM2).toBeCloseTo(0.13, 9);
  });
  test("CON-COV #22 same input, same output", () => {
    const a = cover(roomA(SCREEN), [camA()], RECT_A);
    const b = cover(roomA(SCREEN), [camA()], RECT_A);
    expect(b).toEqual(a);
  });
});
