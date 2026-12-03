// Throwaway: adversarial pass 2. Run: node_modules\.bin\tsx.cmd reports\probes\probe4.ts
import * as E from '../../engine';
import { readFileSync } from 'node:fs';
const sj = JSON.parse(readFileSync('data/scene/room-shell.json', 'utf8'));
const cj = JSON.parse(readFileSync('data/scenario/scenario.json', 'utf8'));
const scene = E.loadScene(sj); const scenario = E.loadScenario(cj);
const run = E.runScenario(scene, scenario);
const A = run.subjects[0].spans[0].frames;
for (const f of A.filter((x: any) => x.tMs >= 7600 && x.tMs <= 8000)) console.log('A', f.tMs, f.observed, JSON.stringify(f.handsSeen), f.head.seen, f.torso.seen, JSON.stringify(f.pin));
const fr = cj.subjects[0].frames.find((f: any) => Math.round(f.t * 1000) === 7800);
console.log('hands at 7.8', JSON.stringify(fr.handsWorld));
console.log('event A', JSON.stringify(run.events[0]));
console.log('furniture', JSON.stringify(sj.furniture.map((f: any) => [f.id, f.min, f.max])));
// planner: camera inside furniture / inside door leaf / at (x,y) just outside
const t = (label: string, cam: any) => { try { const sc = E.loadScene({ ...sj, cameras: [...sj.cameras.filter((c: any) => c.id !== 'cam2'), { ...sj.cameras.find((c: any) => c.id === 'cam2'), ...cam }] }); const r = E.runScenario(sc, scenario); console.log(label, 'OK events', r.events.length); } catch (e: any) { console.log(label, 'THROWS', e.code); } };
t('baseline', {});
for (const f of sj.furniture) t('cam inside ' + f.id, { position: [(f.min[0] + f.max[0]) / 2, (f.min[1] + f.max[1]) / 2, (f.min[2] + f.max[2]) / 2] });
t('cam at height 0.01', { position: [2.5, 0.01, 2.5] });
t('pitch +90 (up)', { pitchDeg: 90 });
t('yaw 400', { yawDeg: 400 });
t('fov 179', { fovDeg: 179 });
t('fov 1', { fovDeg: 1 });
// 30 Hz event time noise on the real data
const s30 = JSON.parse(JSON.stringify(cj)); s30.hz = 30;
for (const s of s30.subjects) { const n: any[] = []; for (let i = 0; i < s.frames.length - 1; i++) for (let k = 0; k < 3; k++) { const a = s.frames[i], b = s.frames[i + 1], u = k / 3; const lerp = (x: any, y: any): any => typeof x === 'number' ? x + (y - x) * u : Array.isArray(x) ? x.map((v, j) => lerp(v, y?.[j])) : x; const o: any = {}; for (const key of Object.keys(a)) o[key] = key === 't' ? a.t + 0.1 * u : lerp(a[key], b[key]); n.push(o); } n.push(s.frames[s.frames.length - 1]); s.frames = n; }
const r30 = E.runScenario(scene, E.loadScenario(s30));
console.log('30Hz events', JSON.stringify(r30.events.map((e: any) => [e.subjectId, e.type, e.startMs, e.endMs, e.durationMs])));
