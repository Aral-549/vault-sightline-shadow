import * as E from '../../engine';
import { readFileSync } from 'node:fs';
const J = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const t = (l: string, f: () => unknown) => { try { console.log(l, '=>', JSON.stringify(f())); } catch (e: any) { console.log(l, '=> THROWS', e?.code ?? 'NO_CODE', String(e?.message).slice(0, 80)); } };
t('furniture id == occluder id (cross-list duplicate)', () => {
  const s = J('data/scene/room-shell.json'); s.furniture.push({ id: 'wardrobe_door', min: [0, 0, 0], max: [0.1, 0.1, 0.1] });
  return E.runScenario(E.loadScene(s), E.loadScenario(J('data/scenario/scenario.json'))).events.length;
});
t('two shell occluders same id', () => {
  const s = J('data/scene/room-shell.json'); s.occluders.push({ ...s.occluders[0] });
  return E.runScenario(E.loadScene(s), E.loadScenario(J('data/scenario/scenario.json'))).events.length;
});
t('shell occluder localMin>localMax (not validated before posing?)', () => {
  const s = J('data/scene/room-shell.json'); s.occluders[0].localMin = [1, 1, 1]; s.occluders[0].localMax = [0, 0, 0];
  return E.runScenario(E.loadScene(s), E.loadScenario(J('data/scenario/scenario.json'))).events.length;
});
t('occluderPose shell pivot missing + no scenario', () => E.occluderPose({ id: 'x', localMin: [0, 0, 0], localMax: [1, 1, 1] } as any, undefined, 0));
t('occluder keyframe t NaN in tMs', () => E.occluderPose({ id: 'x', localMin: [0, 0, 0], localMax: [1, 1, 1], pivot: [0, 0, 0] } as any, { id: 'x', keyframes: [{ t: 0, rotYDeg: 0 }, { t: 1, rotYDeg: 90 }] }, NaN));
t('door pose at tMs=Infinity', () => E.occluderPose({ id: 'x', localMin: [0, 0, 0], localMax: [1, 1, 1], pivot: [0, 0, 0] } as any, { id: 'x', keyframes: [{ t: 0, rotYDeg: 0 }, { t: 1, rotYDeg: 90 }] }, Infinity));
t('seenBy 5000 duplicates ids? 1 cam only ok', () => E.seenBy({ shell: { min: [0, 0, 0], max: [4, 2.5, 3] }, proxies: [] } as any, [{ id: 'a', position: [1, 1, 1], yawDeg: 0, pitchDeg: 0, vFovDeg: 90, imageW: 10, imageH: 10 }] as any, [1, 1, 0]));
t('camera imageW 1.5', () => E.validateCamera({ id: 'a', position: [1, 1, 1], yawDeg: 0, pitchDeg: 0, vFovDeg: 90, imageW: 1.5, imageH: 10 } as any));
t('camera id empty string', () => E.validateCamera({ id: '', position: [1, 1, 1], yawDeg: 0, pitchDeg: 0, vFovDeg: 90, imageW: 10, imageH: 10 } as any).id);
t('camera yaw 1e300', () => E.projectPoint({ id: 'a', position: [1, 1, 1], yawDeg: 1e300, pitchDeg: 0, vFovDeg: 90, imageW: 10, imageH: 10 } as any, [1, 1, 0]).inFrame);
t('camera pitch -90-1e-10 allowed (EPS)', () => E.validateCamera({ id: 'a', position: [1, 1, 1], yawDeg: 0, pitchDeg: -90 - 1e-10, vFovDeg: 90, imageW: 10, imageH: 10 } as any).pitchDeg);
