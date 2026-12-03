// Tests contracts/scale-guard.md (CON-SCALE). Frozen: add cases, never edit or delete one.
import { describe, test } from "vitest";
import { E, expectCode, expectNoThrow } from "./_api";

const ref = (factorApplied: unknown, basis: unknown = "GUESS", extra: Record<string, unknown> = {}) => ({ factorApplied, basis, ...extra });
const scene = (scaleRef: unknown, scale?: unknown) => ({ scaleRef, ...(scale === undefined ? {} : { scale }) });
const scenario = (scaleRef: unknown) => ({ scaleRef });
const run = (s: unknown, c: unknown) => () => E.checkScale(s, c);

describe("CON-SCALE", () => {
  test("CON-SCALE #1 same factor and basis", () => {
    expectNoThrow(run(scene(ref(1.0)), scenario(ref(1.0))));
  });
  test("CON-SCALE #2 scenario factor 1.2", () => {
    expectCode(run(scene(ref(1.0)), scenario(ref(1.2))), "SCALE_MISMATCH");
  });
  test("CON-SCALE #3 scene factor 1.2", () => {
    expectCode(run(scene(ref(1.2)), scenario(ref(1.0))), "SCALE_MISMATCH");
  });
  test("CON-SCALE #4 basis differs", () => {
    expectCode(run(scene(ref(1.0, "GUESS")), scenario(ref(1.0, "MEASURED"))), "SCALE_MISMATCH");
  });
  test("CON-SCALE #5 scenario has no scaleRef", () => {
    expectCode(run(scene(ref(1.0)), {}), "SCALE_MISSING");
  });
  test("CON-SCALE #6 scene has no scaleRef", () => {
    expectCode(run({}, scenario(ref(1.0))), "SCALE_MISSING");
  });
  test("CON-SCALE #7 factor 0 on both sides", () => {
    expectCode(run(scene(ref(0)), scenario(ref(0))), "SCALE_INVALID");
  });
  test("CON-SCALE #8 factor is a string", () => {
    expectCode(run(scene(ref(1.0)), scenario(ref("1.0"))), "SCALE_INVALID");
  });
  test("CON-SCALE #9 no tolerance", () => {
    expectCode(run(scene(ref(1.0)), scenario(ref(1.0000001))), "SCALE_MISMATCH");
  });
  test("CON-SCALE #10 extra fields are ignored", () => {
    expectNoThrow(run(scene(ref(1.0, "GUESS", { method: "text A" })), scenario(ref(1.0, "GUESS", { method: "text B" }))));
  });
  test("CON-SCALE #11 both missing", () => {
    expectCode(run({}, {}), "SCALE_MISSING");
  });
  test("CON-SCALE #12 scene has no pointsTransform", () => {
    expectCode(run({ scaleRef: undefined, scale: undefined }, scenario(ref(1.0))), "SCALE_MISSING");
  });
  test("CON-SCALE #13 scene scale contradicts its own factor", () => {
    expectCode(run(scene(ref(1.0), 1.2), scenario(ref(1.0))), "SCALE_INVALID");
  });
  test("CON-SCALE #14 scene scale equals its factor", () => {
    expectNoThrow(run(scene(ref(1.0), 1.0), scenario(ref(1.0))));
  });
  test("CON-SCALE #15 blank basis", () => {
    expectCode(run(scene(ref(1.0, "  ")), scenario(ref(1.0, "  "))), "SCALE_INVALID");
  });
  test("CON-SCALE #16 basis is trimmed", () => {
    expectNoThrow(run(scene(ref(1.0, "GUESS ")), scenario(ref(1.0, "GUESS"))));
  });
  test("CON-SCALE #17 scenario scaleRef null", () => {
    expectCode(run(scene(ref(1.0)), scenario(null)), "SCALE_MISSING");
  });
  test("CON-SCALE #18 NaN factor", () => {
    expectCode(run(scene(ref(NaN)), scenario(ref(NaN))), "SCALE_INVALID");
  });
  test("CON-SCALE #19 invalid is reported before mismatch", () => {
    expectCode(run(scene(ref(1.0)), scenario(ref(-1.0))), "SCALE_INVALID");
  });
});
