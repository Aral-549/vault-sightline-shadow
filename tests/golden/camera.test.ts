// Tests contracts/camera-conventions.md (CON-CAM). Frozen: add cases, never edit or delete one.
import { describe, expect, test } from "vitest";
import { E, cam, expectCode, expectNoThrow, near, nearVec, type V3 } from "./_api";

const c720 = (pos: V3, yaw: number, pitch: number) => cam("c", pos, yaw, pitch, 60, 1280, 720);
const c1000 = () => cam("c", [0, 0, 0], 0, 0, 90, 1000, 1000);

describe("CON-CAM projection", () => {
  test("CON-CAM #1 axis point is the image centre", () => {
    const r = E.projectPoint(c720([4, 2, 0], 0, -30), [4, 0, -3.4641]);
    near(r.d, 4.0, 3);
    near(r.u, 640.0, 2);
    near(r.v, 360.0, 2);
  });
  test("CON-CAM #2", () => {
    const r = E.projectPoint(c720([4, 2, 0], 0, -30), [5, 0, -3.4641]);
    near(r.d, 4.0, 3);
    near(r.xc, 1, 3);
    near(r.yc, 0, 3);
    near(r.u, 795.88, 2);
    near(r.v, 360.0, 2);
  });
  test("CON-CAM #3", () => {
    const camera = c720([0, 1.5, 0], -90, 0);
    nearVec(E.cameraBasis(camera).right, [0, 0, 1], 4);
    const r = E.projectPoint(camera, [5, 2.5, 1]);
    near(r.d, 5, 3);
    near(r.u, 764.71, 2);
    near(r.v, 235.29, 2);
  });
  test("CON-CAM #4 yaw sign check", () => {
    const r = E.projectPoint(c720([0, 1.5, 0], -90, 0), [5, 1.5, -1]);
    near(r.u, 515.29, 2);
    near(r.v, 360.0, 2);
  });
  test("CON-CAM #5", () => {
    const camera = c720([0, 1.5, 0], 90, 0);
    nearVec(E.cameraBasis(camera).forward, [-1, 0, 0], 4);
    const r = E.projectPoint(camera, [-5, 1.5, 0]);
    near(r.u, 640.0, 2);
    near(r.v, 360.0, 2);
  });
  test("CON-CAM #6", () => {
    const camera = c720([0, 1.5, 0], 180, 0);
    const b = E.cameraBasis(camera);
    nearVec(b.forward, [0, 0, 1], 4);
    nearVec(b.right, [-1, 0, 0], 4);
    const r = E.projectPoint(camera, [0, 1.5, 5]);
    near(r.u, 640.0, 2);
    near(r.v, 360.0, 2);
  });
  test("CON-CAM #7 pitch sign check", () => {
    const camera = c720([0, 1.5, 0], 0, 30);
    const b = E.cameraBasis(camera);
    nearVec(b.forward, [0, 0.5, -0.866], 3);
    nearVec(b.up, [0, 0.866, 0.5], 3);
    const r = E.projectPoint(camera, [0, 4.0, -5]);
    near(r.d, 5.5801, 4);
    near(r.yc, -0.3349, 4);
    near(r.u, 640.0, 2);
    near(r.v, 397.43, 2);
  });
  test("CON-CAM #8 yaw and pitch together", () => {
    const camera = c720([0, 1.5, 0], 90, 30);
    const b = E.cameraBasis(camera);
    nearVec(b.forward, [-0.866, 0.5, 0], 3);
    nearVec(b.right, [0, 0, -1], 4);
    nearVec(b.up, [0.5, 0.866, 0], 3);
    const r = E.projectPoint(camera, [-5, 4, -1]);
    near(r.d, 5.5801, 4);
    near(r.xc, 1, 3);
    near(r.yc, -0.3349, 4);
    near(r.u, 751.74, 2);
    near(r.v, 397.43, 2);
  });
});

describe("CON-CAM frame edges", () => {
  test("CON-CAM #9 on the edge is in frame", () => {
    expect(E.projectPoint(c1000(), [2, 0, -2]).inFrame).toBe(true);
  });
  test("CON-CAM #10 1e-7 over the edge is out", () => {
    expect(E.projectPoint(c1000(), [2.0000001, 0, -2]).inFrame).toBe(false);
  });
  test("CON-CAM #11 d = 0.05 exactly is in", () => {
    expect(E.projectPoint(c1000(), [0, 0, -0.05]).inFrame).toBe(true);
  });
  test("CON-CAM #12 d < 0.05 is out", () => {
    expect(E.projectPoint(c1000(), [0, 0, -0.0499]).inFrame).toBe(false);
  });
  test("CON-CAM #13 behind the camera is out", () => {
    expect(E.projectPoint(c1000(), [0, 0, 1]).inFrame).toBe(false);
  });
});

describe("CON-CAM errors and normalisation", () => {
  test("CON-CAM #14 roll 5", () => {
    expectCode(() => E.validateCamera(cam("c", [0, 1, 0], 0, 0, 60, 1280, 720, { rollDeg: 5 })), "ROLL_UNSUPPORTED");
  });
  test("CON-CAM #15 vFovDeg 0, 180, -10", () => {
    for (const f of [0, 180, -10]) {
      expectCode(() => E.validateCamera(cam("c", [0, 1, 0], 0, 0, f, 1280, 720)), "CAMERA_INVALID");
    }
  });
  test("CON-CAM #16 imageW 0", () => {
    expectCode(() => E.validateCamera(cam("c", [0, 1, 0], 0, 0, 60, 0, 720)), "CAMERA_INVALID");
  });
  test("CON-CAM #17 pitch -91", () => {
    expectCode(() => E.validateCamera(cam("c", [0, 1, 0], 0, -91, 60, 1280, 720)), "CAMERA_INVALID");
  });
  test("CON-CAM #18 pitch -90 is valid, yaw still defines right", () => {
    const camera = cam("c", [0, 1, 0], 0, -90, 60, 1280, 720);
    expectNoThrow(() => E.validateCamera(camera));
    const b = E.cameraBasis(camera);
    nearVec(b.forward, [0, -1, 0], 4);
    nearVec(b.right, [1, 0, 0], 4);
    const turned = E.cameraBasis(cam("c", [0, 1, 0], 90, -90, 60, 1280, 720));
    nearVec(turned.right, [0, 0, -1], 4);
  });
  test("CON-CAM #19 NaN yaw, NaN position", () => {
    expectCode(() => E.validateCamera(cam("c", [0, 1, 0], NaN, 0, 60, 1280, 720)), "CAMERA_INVALID");
    expectCode(() => E.validateCamera(cam("c", [0, NaN, 0], 0, 0, 60, 1280, 720)), "CAMERA_INVALID");
  });
  test("CON-CAM #20 yaw 270 is the same as -90", () => {
    const a = E.cameraBasis(cam("c", [0, 1, 0], 270, 0, 60, 1280, 720));
    const b = E.cameraBasis(cam("c", [0, 1, 0], -90, 0, 60, 1280, 720));
    nearVec(a.forward, b.forward, 6);
    nearVec(a.right, b.right, 6);
    nearVec(a.forward, [1, 0, 0], 4);
  });
  test("CON-CAM #21 yaw -180 is the same as 180", () => {
    const a = E.cameraBasis(cam("c", [0, 1, 0], -180, 0, 60, 1280, 720));
    const b = E.cameraBasis(cam("c", [0, 1, 0], 180, 0, 60, 1280, 720));
    nearVec(a.forward, b.forward, 6);
    nearVec(a.right, b.right, 6);
    nearVec(a.forward, [0, 0, 1], 4);
  });
  test("CON-CAM #22 roll 5 and vFov 0: CAMERA_INVALID first", () => {
    expectCode(() => E.validateCamera(cam("c", [0, 1, 0], 0, 0, 0, 1280, 720, { rollDeg: 5 })), "CAMERA_INVALID");
  });
});
