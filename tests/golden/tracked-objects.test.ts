import { describe, expect, it } from 'vitest';
import { EngineError, observeObjectsAt, type Camera, type FixedProxy, type TrackedObject } from '../../engine';

const shell = { min: [0, 0, 0] as [number, number, number], max: [6, 3, 6] as [number, number, number] };
const pillar: FixedProxy = { id: 'pillar', min: [2.8, 0, 2.8], max: [3.2, 2.2, 3.2] };
const cam1: Camera = {
  id: 'cam1',
  position: [0.5, 2.5, 0.5],
  yawDeg: -135,
  pitchDeg: -35,
  rollDeg: 0,
  vFovDeg: 75,
  imageW: 1280,
  imageH: 720,
};

describe('CON-FORENSICS trackedObjects visibility', () => {
  it('returns [] for empty trackedObjects', () => {
    expect(observeObjectsAt({ shell, proxies: [pillar] }, [cam1], [], 1000)).toEqual([]);
  });

  it('case 1: marks an open COCO backpack as OBSERVED with exact pos and null pin', () => {
    const objs: TrackedObject[] = [
      {
        id: 'obj_bp',
        category: 'backpack',
        frames: [{ t: 1.0, pos: [1.5, 0, 1.5], size: [0.35, 0.5, 0.3], heldBySubjectId: 'subject_a' }],
      },
    ];
    const [res] = observeObjectsAt({ shell, proxies: [pillar] }, [cam1], objs, 1000);
    expect(res.state).toBe('OBSERVED');
    expect(res.observed).toBe(true);
    expect(res.category).toBe('backpack');
    expect(res.seenByCams).toEqual(['cam1']);
    expect(res.pos).toEqual([1.5, 0, 1.5]);
    expect(res.heldBySubjectId).toBe('subject_a');
    expect(res.pin).toBeNull();
  });

  it('case 2: hides ground-truth pos behind pillar and falls back to last-seen pin', () => {
    const objs: TrackedObject[] = [
      {
        id: 'obj_chair',
        category: 'chair',
        label: 'Rolling Chair',
        frames: [
          { t: 0.0, pos: [1.5, 0, 1.5], size: [0.5, 0.85, 0.5] },
          { t: 0.4, pos: [4.5, 0, 4.5], size: [0.5, 0.85, 0.5] },
        ],
      },
    ];
    const [res] = observeObjectsAt({ shell, proxies: [pillar] }, [cam1], objs, 400);
    expect(res.state).toBe('UNOBSERVED');
    expect(res.observed).toBe(false);
    expect(res.pos).toBeNull();
    expect(res.blockerId).toBe('pillar');
    expect(res.pin).toEqual({ pos: [1.5, 0, 1.5], camId: 'cam1', tMs: 0 });
  });

  it('case 3: linearly interpolates pose within <= maxGapMs', () => {
    const objs: TrackedObject[] = [
      {
        id: 'obj_bat',
        category: 'baseball bat',
        frames: [
          { t: 0.0, pos: [1.2, 0.5, 1.2], size: [0.15, 0.8, 0.15], yawDeg: 0 },
          { t: 0.4, pos: [1.8, 0.5, 1.8], size: [0.15, 0.8, 0.15], yawDeg: 40 },
        ],
      },
    ];
    const [res] = observeObjectsAt({ shell, proxies: [pillar] }, [cam1], objs, 200);
    expect(res.observed).toBe(true);
    expect(res.pos?.[0]).toBeCloseTo(1.5, 6);
    expect(res.pos?.[2]).toBeCloseTo(1.5, 6);
    expect(res.yawDeg).toBeCloseTo(20, 6);
  });

  it('case 4: refuses to interpolate across gaps > 500ms', () => {
    const objs: TrackedObject[] = [
      {
        id: 'obj_bag',
        category: 'handbag',
        frames: [
          { t: 0.0, pos: [1.5, 0, 1.5], size: [0.3, 0.35, 0.2] },
          { t: 2.0, pos: [2.0, 0, 2.0], size: [0.3, 0.35, 0.2] },
        ],
      },
    ];
    const [res] = observeObjectsAt({ shell, proxies: [pillar] }, [cam1], objs, 1000);
    expect(res.state).toBe('UNOBSERVED');
    expect(res.pos).toBeNull();
    expect(res.pin).toEqual({ pos: [1.5, 0, 1.5], camId: 'cam1', tMs: 0 });
  });

  it('case 5 & edge cases: rejects bad size / duplicate id and clamps tall objects cleanly', () => {
    const badSize: TrackedObject[] = [
      { id: 'o1', category: 'laptop', frames: [{ t: 0, pos: [1, 0, 1], size: [0, 0.3, 0.3] }] },
    ];
    expect(() => observeObjectsAt({ shell, proxies: [] }, [cam1], badSize, 0)).toThrow(EngineError);

    const dupId: TrackedObject[] = [
      { id: 'dup', category: 'cup', frames: [{ t: 0, pos: [1.5, 0, 1.5], size: [0.1, 0.15, 0.1] }] },
      { id: 'dup', category: 'bottle', frames: [{ t: 0, pos: [1.6, 0, 1.6], size: [0.1, 0.25, 0.1] }] },
    ];
    expect(() => observeObjectsAt({ shell, proxies: [] }, [cam1], dupId, 0)).toThrow(EngineError);

    // Tall object touching top of 3 m room still evaluates safely instead of POINT_INVALID
    const tall: TrackedObject[] = [
      { id: 'tall', category: 'tv', frames: [{ t: 0, pos: [1.5, 2.5, 1.5], size: [0.8, 1.4, 0.2] }] },
    ];
    const [tallRes] = observeObjectsAt({ shell, proxies: [] }, [cam1], tall, 0);
    expect(['OBSERVED', 'UNOBSERVED']).toContain(tallRes.state);
  });

  it('CON-RECON3D #1/#2/#5: propagates cluster geometry and staticInScan without breaking legacy objects', () => {
    const objs: TrackedObject[] = [
      {
        id: 'obj_cluster',
        category: 'chair',
        staticInScan: false,
        geometry: {
          kind: 'cluster',
          pointsRel: [-0.2, 0, -0.2, 0.2, 0, -0.2, 0.2, 0.8, 0.2, -0.2, 0.8, 0.2],
        },
        frames: [
          { t: 0.0, pos: [1.5, 0, 1.5], size: [0.4, 0.8, 0.4] },
          { t: 0.2, pos: [1.55, 0, 1.55], size: [0.4, 0.8, 0.4] },
          { t: 0.4, pos: [1.6, 0, 1.6], size: [0.4, 0.8, 0.4] },
        ],
      },
      {
        id: 'obj_legacy',
        category: 'bottle',
        frames: [{ t: 0.0, pos: [1.2, 0, 1.2], size: [0.1, 0.25, 0.1] }],
      },
    ];
    const [resCluster, resLegacy] = observeObjectsAt({ shell, proxies: [] }, [cam1], objs, 100);
    expect(resCluster.observed).toBe(true);
    expect(resCluster.staticInScan).toBe(false);
    expect(resCluster.geometry?.kind).toBe('cluster');
    expect(resCluster.geometry?.pointsRel.length).toBe(12);
    expect(resLegacy.staticInScan).toBe(false);
    expect(resLegacy.geometry).toBeNull();
  });

  it('CON-RECON3D #3: rejects invalid cluster geometry (non-3 tuple, NaN, empty, oversized)', () => {
    const badTuple: TrackedObject[] = [
      {
        id: 'bad_tuple',
        category: 'chair',
        geometry: { kind: 'cluster', pointsRel: [0, 1] },
        frames: [{ t: 0, pos: [1.5, 0, 1.5], size: [0.4, 0.8, 0.4] }],
      },
    ];
    expect(() => observeObjectsAt({ shell, proxies: [] }, [cam1], badTuple, 0)).toThrow(EngineError);

    const badNan: TrackedObject[] = [
      {
        id: 'bad_nan',
        category: 'chair',
        geometry: { kind: 'cluster', pointsRel: [0, Number.NaN, 0] },
        frames: [{ t: 0, pos: [1.5, 0, 1.5], size: [0.4, 0.8, 0.4] }],
      },
    ];
    expect(() => observeObjectsAt({ shell, proxies: [] }, [cam1], badNan, 0)).toThrow(EngineError);

    const tooBig: TrackedObject[] = [
      {
        id: 'too_big',
        category: 'chair',
        geometry: { kind: 'cluster', pointsRel: new Array(6003).fill(0.1) },
        frames: [{ t: 0, pos: [1.5, 0, 1.5], size: [0.4, 0.8, 0.4] }],
      },
    ];
    expect(() => observeObjectsAt({ shell, proxies: [] }, [cam1], tooBig, 0)).toThrow(EngineError);
  });
});
