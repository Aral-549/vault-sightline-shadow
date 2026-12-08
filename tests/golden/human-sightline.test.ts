// Tests contracts/human-sightline.md (CON-HUMAN).
// Adversarial cases co-authored with DeepSeek V3.2 via AWS Bedrock and verified against contract geometry.
import { describe, expect, test } from 'vitest';
import { CAB, CAB2, E, SHELL, camA, expectCode, leaf, nearVec, room, type V3 } from './_api';

const { stepDummyPos, probeDummyCctv, evaluateHumanSightline } = E;

describe('CON-HUMAN dummy walking & collision', () => {
  const cabRoom = room(CAB);

  test('CON-HUMAN #1 free movement flush to boundary', () => {
    const res = stepDummyPos(cabRoom, [1.0, 0, 0.5], [0.3, 0.2], 0.2);
    nearVec(res.pos, [1.3, 0, 0.7], 9);
    expect(res.blocked).toBe(false);
    expect(res.blockerId).toBeNull();
  });

  test('CON-HUMAN #2 clamped to shell wall', () => {
    const res = stepDummyPos(cabRoom, [0.5, 0, 0.5], [-1.0, 0], 0.2);
    nearVec(res.pos, [0.2, 0, 0.5], 9);
    expect(res.blocked).toBe(true);
    expect(res.blockerId).toBe('SHELL');
  });

  test('CON-HUMAN #3 pushed by fixed proxy along smallest penetration', () => {
    const res = stepDummyPos(cabRoom, [1.2, 0, 1.0], [0.2, 0], 0.2);
    nearVec(res.pos, [1.3, 0, 1.0], 9);
    expect(res.blocked).toBe(true);
    expect(res.blockerId).toBe('cab');
  });

  test('CON-HUMAN #4 pushed by oriented rotated door leaf', () => {
    const res = stepDummyPos(room(leaf(90)), [1.9, 0, 1.2], [0, 0], 0.2);
    nearVec(res.pos, [1.77, 0, 1.2], 9);
    expect(res.blocked).toBe(true);
    expect(res.blockerId).toBe('leaf');
  });

  test('CON-HUMAN #5 overhead shelf >= 1.75 m ignored', () => {
    const shelf = { id: 'shelf', min: [1.5, 1.8, 0.9] as V3, max: [2.5, 2.2, 1.1] as V3 };
    const res = stepDummyPos(room(shelf), [1.8, 0, 1.0], [0, 0], 0.2);
    nearVec(res.pos, [1.8, 0, 1.0], 9);
    expect(res.blocked).toBe(false);
    expect(res.blockerId).toBeNull();
  });

  test('CON-HUMAN #6 narrow shell throws FLOOR_RECT_OUTSIDE_SHELL', () => {
    const narrow = { shell: { min: [0, 0, 0] as V3, max: [0.3, 2.5, 3] as V3 }, proxies: [] };
    expectCode(() => stepDummyPos(narrow, [0.15, 0, 1.5], [0, 0], 0.2), 'FLOOR_RECT_OUTSIDE_SHELL');
  });
});

describe('CON-HUMAN person-to-person sightline', () => {
  const cabRoom = room(CAB);

  test('CON-HUMAN #7 dummy sees head and torso above cab, hand blocked by cab', () => {
    const observer = { kind: 'dummy' as const, floorPos: [2, 0, 0.2] as V3, yawDeg: 180, pitchDeg: 0 };
    const target = { kind: 'dummy' as const, floorPos: [2, 0, 1.8] as V3, handsWorld: [[2, 0.7, 1.8] as V3] };
    const res = evaluateHumanSightline(cabRoom, observer, target);
    expect(res.status).toBe('OK');
    expect(res.canSeeAny).toBe(true);
    expect(res.parts?.head.state).toBe('SEEN');
    expect(res.parts?.torso.state).toBe('SEEN');
    expect(res.parts?.hands[0]).toEqual({ state: 'BLOCKED', blockerId: 'cab' });
  });

  test('CON-HUMAN #8 observer not observed -> OBSERVER_NOT_OBSERVED', () => {
    const observer = {
      kind: 'subject' as const, id: 'A', observed: false, headSeen: true,
      floorPos: [1, 0, 1] as V3, yawDeg: 0, pitchDeg: 0,
    };
    const res = evaluateHumanSightline(cabRoom, observer, { kind: 'dummy', floorPos: [2, 0, 1] });
    expect(res).toEqual({ status: 'OBSERVER_NOT_OBSERVED', canSeeAny: false, parts: null });
  });

  test('CON-HUMAN #9 observer head not seen -> OBSERVER_NOT_OBSERVED', () => {
    const observer = {
      kind: 'subject' as const, id: 'A', observed: true, headSeen: false,
      floorPos: [1, 0, 1] as V3, yawDeg: 0, pitchDeg: 0,
    };
    const res = evaluateHumanSightline(cabRoom, observer, { kind: 'dummy', floorPos: [2, 0, 1] });
    expect(res).toEqual({ status: 'OBSERVER_NOT_OBSERVED', canSeeAny: false, parts: null });
  });

  test('CON-HUMAN #10 target subject not observed -> TARGET_NOT_OBSERVED', () => {
    const observer = { kind: 'dummy' as const, floorPos: [1, 0, 1] as V3, yawDeg: 0, pitchDeg: 0 };
    const target = {
      kind: 'subject' as const, id: 'B', observed: false, headSeen: true, torsoSeen: true,
      handsSeen: [true, true], floorPos: [2, 0, 1] as V3, handsWorld: [[1.8, 0.9, 1], [2.2, 0.9, 1]] as V3[],
    };
    const res = evaluateHumanSightline(cabRoom, observer, target);
    expect(res).toEqual({ status: 'TARGET_NOT_OBSERVED', canSeeAny: false, parts: null });
  });

  test('CON-HUMAN #11 unobserved target hands -> TARGET_PART_UNVERIFIED', () => {
    const observer = { kind: 'dummy' as const, floorPos: [2, 0, 0.2] as V3, yawDeg: 180, pitchDeg: 0 };
    const target = {
      kind: 'subject' as const, id: 'B', observed: true, headSeen: true, torsoSeen: true,
      handsSeen: [false, false], floorPos: [2, 0, 1.8] as V3, handsWorld: [[1.8, 0.9, 1.8], [2.2, 0.9, 1.8]] as V3[],
    };
    const res = evaluateHumanSightline(cabRoom, observer, target);
    expect(res.status).toBe('OK');
    expect(res.parts?.head.state).toBe('SEEN');
    expect(res.parts?.torso.state).toBe('SEEN');
    expect(res.parts?.hands).toEqual([
      { state: 'TARGET_PART_UNVERIFIED', blockerId: null },
      { state: 'TARGET_PART_UNVERIFIED', blockerId: null },
    ]);
  });

  test('CON-HUMAN #12 observer facing away -> all OUT_OF_FRAME', () => {
    const observer = { kind: 'dummy' as const, floorPos: [2, 0, 0.2] as V3, yawDeg: 0, pitchDeg: 0 };
    const target = { kind: 'dummy' as const, floorPos: [2, 0, 1.8] as V3 };
    const res = evaluateHumanSightline(cabRoom, observer, target);
    expect(res.status).toBe('OK');
    expect(res.canSeeAny).toBe(false);
    expect(res.parts?.head.state).toBe('OUT_OF_FRAME');
    expect(res.parts?.torso.state).toBe('OUT_OF_FRAME');
    res.parts?.hands.forEach((h: any) => expect(h.state).toBe('OUT_OF_FRAME'));
  });
});

describe('CON-HUMAN adversarial edge cases', () => {
  const cabRoom = room(CAB);

  test('invalid pos / deltaXZ / radius -> POINT_INVALID', () => {
    expectCode(() => stepDummyPos(cabRoom, [NaN, 0, 0], [0, 0], 0.2), 'POINT_INVALID');
    expectCode(() => stepDummyPos(cabRoom, [1, 0, 1], [Infinity, 0], 0.2), 'POINT_INVALID');
    expectCode(() => stepDummyPos(cabRoom, [1, 0, 1], null as any, 0.2), 'POINT_INVALID');
    expectCode(() => stepDummyPos(cabRoom, [1, 0, 1], [0, 0], 0), 'POINT_INVALID');
    expectCode(() => stepDummyPos(cabRoom, [1, 0, 1], [0, 0], 1.1), 'POINT_INVALID');
  });

  test('squeezed between adjacent proxies CAB and CAB2', () => {
    const res = stepDummyPos(room(CAB, CAB2), [2.3, 0, 1.0], [0.1, 0], 0.2);
    nearVec(res.pos, [2.7, 0, 0.7], 9);
    expect(res.blocked).toBe(true);
    expect(res.blockerId).toBe('cab');
  });

  test('exact 4-way tie chooses -X first', () => {
    const box = { id: 'box', min: [1.8, 0, 1.3] as V3, max: [2.2, 1.0, 1.7] as V3 };
    const res = stepDummyPos({ shell: SHELL, proxies: [box] }, [2.0, 0, 1.5], [0, 0], 0.2);
    nearVec(res.pos, [1.6, 0, 1.5], 9);
    expect(res.blocked).toBe(true);
    expect(res.blockerId).toBe('box');
  });

  test('probeDummyCctv validates world and cameras cleanly without TypeError', () => {
    const dummy = { floorPos: [1, 0, 1] as V3, yawDeg: 0 };
    expectCode(() => probeDummyCctv(null as any, [camA()], dummy), 'SHELL_INVALID');
    expectCode(() => probeDummyCctv(cabRoom, null as any, dummy), 'CAMERA_INVALID');
    const ok = probeDummyCctv(cabRoom, [camA()], { floorPos: [2, 0, 2] as V3, yawDeg: 0 });
    expect(ok.observed).toBe(true);
  });

  test('evaluateHumanSightline placement and shape checks', () => {
    const dummyTgt = { kind: 'dummy' as const, floorPos: [3, 0, 1] as V3 };
    expectCode(
      () => evaluateHumanSightline(cabRoom, { kind: 'dummy', floorPos: [1, 0, 1], yawDeg: 0, pitchDeg: 0, eyePos: [10, 1.6, 1] }, dummyTgt),
      'CAMERA_OUTSIDE_SHELL',
    );
    expectCode(
      () => evaluateHumanSightline(cabRoom, { kind: 'dummy', floorPos: [2, 0, 1], yawDeg: 0, pitchDeg: 0, eyePos: [2, 0.6, 1.0] }, dummyTgt),
      'CAMERA_INSIDE_OCCLUDER',
    );
    expectCode(
      () => evaluateHumanSightline(cabRoom, { kind: 'dummy', floorPos: [1, 0, 1], yawDeg: NaN, pitchDeg: 0 }, dummyTgt),
      'CAMERA_INVALID',
    );
    expectCode(
      () =>
        evaluateHumanSightline(
          cabRoom,
          { kind: 'dummy', floorPos: [1, 0, 1], yawDeg: 0, pitchDeg: 0 },
          {
            kind: 'subject', id: 'B', observed: true, headSeen: true, torsoSeen: true,
            handsSeen: [true], floorPos: [2, 0, 1], handsWorld: [[1.8, 0.9, 1], [2.2, 0.9, 1]],
          },
        ),
      'SUBJECT_INVALID',
    );
  });
});
