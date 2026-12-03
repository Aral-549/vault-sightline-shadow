// Throwaway probe 2: hz 30 span splitting, clean reruns, differential fuzz, independent re-check of the real run.
import * as E from '../../engine';
import { readFileSync, writeFileSync } from 'node:fs';

const out: string[] = [];
const log = (s: string) => { out.push(s); console.log(s); };
const J = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const t = (label: string, fn: () => unknown) => {
  try { log(`${label} => ${JSON.stringify(fn())}`); } catch (e: any) { log(`${label} => THROWS code=${e?.code ?? 'NO_CODE'} (${String(e?.message).slice(0, 80)})`); }
};

// ---------- A. hz 30 / 24 / 15 with a clean 2 s unobserved stretch ----------
log('## A. fps vs dtMs rounding (tiny CON-RUN scene; subject S2 at z=0.04 is never observed)');
const tiny = () => ({
  shell: { min: [0, 0, 0], max: [4, 2.5, 3] }, furniture: [{ id: 'cab', min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1] }], occluders: [],
  cameras: [{ id: 'A', position: [2, 2, 0], yawDeg: 180, pitchDeg: 0, rollDeg: 0, fovDeg: 90, resolution: [1000, 1000] }],
  walkableFloor: { outer: [[0, 0], [4, 0], [4, 3], [0, 3]], holesRectXZ: [] }, pointsTransform: { scale: 1, scaleRef: { factorApplied: 1, basis: 'GUESS' } },
});
for (const hz of [10, 25, 30, 24, 15, 60]) {
  const n = hz * 2; // 2 seconds
  const frames = Array.from({ length: n }, (_, k) => ({ t: k / hz, floorPos: [2, 0, 0.04], handsWorld: [[1.9, 0.5, 0.04], [2.1, 0.5, 0.04]] }));
  const sc = { hz, scaleRef: { factorApplied: 1, basis: 'GUESS' }, occluders: [], subjects: [{ id: 'S2', frames }] };
  t(`A hz=${hz} (${n} frames, never observed, 2000 ms)`, () => {
    const r = E.runScenario(E.loadScene(tiny() as any), E.loadScenario(sc as any));
    return { spans: r.subjects[0].spans.map((s: any) => s.frames.length), events: r.events.map((e: any) => [e.type, e.startMs, e.endMs, e.durationMs]) };
  });
}

// ---------- B. clean reruns ----------
log('## B. clean reruns of contaminated probes');
const sceneJ = () => J('data/scene/room-shell.json');
const scenJ = () => J('data/scenario/scenario.json');
t('B1 occluder keyframes without pos', () => { const j = scenJ(); j.occluders[0].keyframes.forEach((k: any) => delete k.pos); return E.runScenario(E.loadScene(sceneJ()), E.loadScenario(j)).events.length; });
t('B2 occluder with no pivot and no keyframe pos', () => { const j = scenJ(); delete j.occluders[0].pivot; j.occluders[0].keyframes.forEach((k: any) => delete k.pos); return E.runScenario(E.loadScene(sceneJ()), E.loadScenario(j)).events.length; });
const sc0 = E.loadScene(sceneJ()); const door = (ms: number) => E.poseOccluders(sc0.occluders, E.loadScenario(scenJ()).occluders, ms);
t('B3 real coverage door closed vs open(100deg), 2 cams', () => {
  const f = (ms: number) => E.computeCoverage({ shell: sc0.shell, proxies: [...sc0.proxies, ...door(ms)], cameras: sc0.cameras, floorRect: sc0.floorRect, holes: sc0.holes } as any);
  const a = f(0), b = f(8000);
  return { closed: [a.floor.seen, a.floor.total, a.hand.seen, a.hand.total], open: [b.floor.seen, b.floor.total, b.hand.seen, b.hand.total] };
});
t('B4 P1b redo wide cam: point on back face (2,0.5,1.1)', () => E.pointState({ shell: { min: [0, 0, 0], max: [4, 2.5, 3] }, proxies: [{ id: 'cab', min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1] }] } as any, { id: 'W', position: [2, 2, 0], yawDeg: 180, pitchDeg: 0, rollDeg: 0, vFovDeg: 140, imageW: 1000, imageH: 1000 }, [2, 0.5, 1.1]));
t('B5 loadScenario aliasing: mutate keyframe of result changes the source JSON?', () => { const j = scenJ(); const s = E.loadScenario(j); s.occluders[0].keyframes[0].rotYDeg = 77; return j.occluders[0].keyframes[0].rotYDeg; });

// ---------- C. differential fuzz of pointState vs dense sampling ----------
log('## C. differential fuzz: engine pointState vs 40000-sample brute force (strict interior depth > 1e-7)');
let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const R = (a: number, b: number) => a + (b - a) * rnd();
const SH = { min: [0, 0, 0] as any, max: [4, 2.5, 3] as any };
const snap = (v: number) => Math.round(v * 4) / 4; // quarter-metre grid => many exact edge/corner/face hits
function strictInside(p: any, q: number[], depth: number) {
  let l = q;
  if (p.pivot) { const r = (p.rotYDeg * Math.PI) / 180, dx = q[0] - p.pivot[0], dy = q[1] - p.pivot[1], dz = q[2] - p.pivot[2]; l = [dx * Math.cos(r) - dz * Math.sin(r), dy, dx * Math.sin(r) + dz * Math.cos(r)]; }
  const mn = p.pivot ? p.localMin : p.min, mx = p.pivot ? p.localMax : p.max;
  return [0, 1, 2].every((i) => l[i] > mn[i] + depth && l[i] < mx[i] - depth);
}
let diffs = 0, total = 0; const samples: string[] = [];
for (let it = 0; it < 3000; it++) {
  const proxies: any[] = [];
  const nb = 1 + Math.floor(rnd() * 3);
  for (let b = 0; b < nb; b++) {
    const x0 = snap(R(0, 3)), z0 = snap(R(0, 2.5)); const w = 0.25 + snap(R(0, 1.5)) , d = 0.25 + snap(R(0, 1)), h = 0.25 + snap(R(0, 1.5));
    proxies.push({ id: 'p' + b, min: [x0, 0, z0], max: [Math.min(4, x0 + w), Math.min(2.5, h), Math.min(3, z0 + d)] });
  }
  if (rnd() < 0.5) proxies.push({ id: 'leaf', pivot: [snap(R(0.5, 3.5)), 0, snap(R(0.5, 2.5))], rotYDeg: [0, 45, 90, 30][Math.floor(rnd() * 4)], localMin: [0, 0, -0.25], localMax: [0.5, 2, 0] });
  const camPos = [snap(R(0, 4)), snap(R(1.5, 2.5)), snap(R(0, 3))];
  const cam = { id: 'c', position: camPos, yawDeg: R(-180, 180), pitchDeg: R(-60, 0), rollDeg: 0, vFovDeg: 120, imageW: 1000, imageH: 1000 };
  if (proxies.some((p) => strictInside(p, camPos, 1e-9))) continue;
  const pt = [snap(R(0, 4)), snap(R(0, 2.5)), snap(R(0, 3))];
  let res: any; try { res = E.pointState({ shell: SH, proxies } as any, cam as any, pt as any); } catch (e: any) { continue; }
  if (res.state !== 'SEEN' && res.state !== 'BLOCKED') continue;
  total++;
  let blocked = false;
  for (let i = 1; i < 40000; i++) { const u = i / 40000; const q = [0, 1, 2].map((k) => camPos[k] + u * (pt[k] - camPos[k])); if (proxies.some((p) => strictInside(p, q, 1e-7))) { blocked = true; break; } }
  if ((res.state === 'BLOCKED') !== blocked) { diffs++; if (samples.length < 8) samples.push(JSON.stringify({ res, brute: blocked ? 'BLOCKED' : 'SEEN', cam: camPos, pt, proxies })); }
}
log(`C fuzz compared=${total} diffs=${diffs}`); samples.forEach((s) => log('  ' + s));

// ---------- D. independent re-check of the real run (own geometry, contract rules) ----------
log('## D. independent re-implementation vs engine on data/ (every frame)');
{
  const sj = sceneJ(), cj = scenJ();
  const cams = sj.cameras.map((c: any) => ({ ...c, w: c.resolution[0], h: c.resolution[1] }));
  const doorShell = sj.occluders[0], doorSc = cj.occluders[0];
  const rotAt = (ms: number) => { const tt = ms / 1000, k = doorSc.keyframes; if (tt <= k[0].t) return k[0].rotYDeg; if (tt >= k[k.length - 1].t) return k[k.length - 1].rotYDeg; let i = 0; while (k[i + 1].t < tt) i++; return k[i].rotYDeg + ((tt - k[i].t) / (k[i + 1].t - k[i].t)) * (k[i + 1].rotYDeg - k[i].rotYDeg); };
  const boxes = (ms: number) => [...sj.furniture.map((f: any) => ({ id: f.id, min: f.min, max: f.max })), { id: doorShell.id, piv: doorSc.pivot, rot: rotAt(ms), min: doorShell.localMin, max: doorShell.localMax }];
  const inside = (b: any, q: number[], eps: number) => { let l = q; if (b.piv) { const r = (b.rot * Math.PI) / 180, dx = q[0] - b.piv[0], dy = q[1] - b.piv[1], dz = q[2] - b.piv[2]; l = [dx * Math.cos(r) - dz * Math.sin(r), dy, dx * Math.sin(r) + dz * Math.cos(r)]; } return [0, 1, 2].every((i) => l[i] > b.min[i] + eps && l[i] < b.max[i] - eps); };
  const proj = (c: any, p: number[]) => { const y = (c.yawDeg * Math.PI) / 180, pt = (c.pitchDeg * Math.PI) / 180; const f = [-Math.sin(y) * Math.cos(pt), Math.sin(pt), -Math.cos(y) * Math.cos(pt)], r = [Math.cos(y), 0, -Math.sin(y)], u = [Math.sin(y) * Math.sin(pt), Math.cos(pt), Math.cos(y) * Math.sin(pt)]; const rel = p.map((v, i) => v - c.position[i]); const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; const d = dot(rel, f), xc = dot(rel, r), yc = dot(rel, u); const th = Math.tan((c.fovDeg * Math.PI) / 360); return d >= 0.05 - 1e-9 && Math.abs(xc) <= d * (c.w / c.h) * th + 1e-9 && Math.abs(yc) <= d * th + 1e-9; };
  const seen = (c: any, p: number[], ms: number) => {
    const sh = sj.shell; if (![0, 1, 2].every((i) => p[i] >= sh.min[i] - 1e-9 && p[i] <= sh.max[i] + 1e-9)) return false;
    const bs = boxes(ms); if (bs.some((b) => inside(b, p, 1e-9))) return false;
    if (!proj(c, p) || Math.hypot(...p.map((v, i) => v - c.position[i])) > 20) return false;
    for (let i = 1; i < 60000; i++) { const u = i / 60000; const q = p.map((v, k) => c.position[k] + u * (v - c.position[k])); if (bs.some((b) => inside(b, q, 1e-6))) return false; }
    return true;
  };
  const real = E.runScenario(E.loadScene(sj), E.loadScenario(cj));
  let mism = 0, frames = 0, pinBad = 0, drawnUnseen = 0;
  const myEvents: any[] = [];
  for (const sub of cj.subjects) {
    const eng = real.subjects.find((s: any) => s.id === sub.id)!;
    const fl = eng.spans.flatMap((s: any) => s.frames);
    const handsSeenSeries: boolean[] = [], obsSeries: boolean[] = [], ts: number[] = [];
    sub.frames.forEach((fr: any) => {
      const ms = Math.round(fr.t * 1000); const [x, y, z] = fr.floorPos;
      const head = [x, y + 1.6, z], torso = [x, y + 1.2, z];
      const sg = (pts: number[][]) => cams.some((c: any) => pts.some((p) => seen(c, p, ms)));
      const gs = [sg([head]), sg([torso]), sg(fr.handsWorld)];
      const obs = gs.filter(Boolean).length >= 2;
      const e = fl.find((f: any) => f.tMs === ms); frames++;
      if (!e || e.observed !== obs || e.groupsSeen !== gs.filter(Boolean).length) { mism++; if (mism < 6) log(`  MISMATCH ${sub.id} t=${ms} mine=${gs} eng=${JSON.stringify(e)}`); }
      handsSeenSeries.push(gs[2]); obsSeries.push(obs); ts.push(ms);
    });
    const runs = (flags: boolean[], type: string) => { let i = 0; while (i < flags.length) { if (flags[i]) { i++; continue; } let j = i; while (j + 1 < flags.length && !flags[j + 1]) j++; const dur = ts[j] - ts[i] + 100; if (dur >= 400) myEvents.push({ id: sub.id, type, startMs: ts[i], endMs: ts[j] + 100 }); i = j + 1; } };
    runs(handsSeenSeries, 'BLIND_SPOT_GAP'); runs(obsSeries, 'SUBJECT_UNOBSERVED');
    // pin honesty: unobserved frame pin must equal floorPos of last observed frame
    let last: any = null;
    for (const f of fl) { const src = sub.frames.find((s: any) => Math.round(s.t * 1000) === f.tMs); if (f.observed) { last = src.floorPos; if (f.pin !== null) pinBad++; } else { const exp = last; if (JSON.stringify(f.pin?.pos ?? null) !== JSON.stringify(exp)) pinBad++; if (f.pin?.pos && JSON.stringify(f.pin.pos) === JSON.stringify(src.floorPos) && JSON.stringify(exp) !== JSON.stringify(src.floorPos)) drawnUnseen++; } }
  }
  log(`D frames=${frames} observed/groups mismatches=${mism} pinBad=${pinBad} pinAtUnseenTruePos=${drawnUnseen}`);
  const eng = real.events.map((e: any) => ({ id: e.subjectId, type: e.type, startMs: e.startMs, endMs: e.endMs }));
  log('D engine events: ' + JSON.stringify(eng));
  log('D my events    : ' + JSON.stringify(myEvents));
}

writeFileSync('reports/probes/probe2.out.txt', out.join('\n'));
