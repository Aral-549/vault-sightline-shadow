// Throwaway: adversarial pass 2 fuzz of computeCoverage and observe (not fuzzed in pass 1). Run: node_modules\.bin\tsx.cmd reports\probes\probe5.ts
import * as E from '../../engine';
let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const r = (a: number, b: number) => a + (b - a) * rnd();
const SHELL = { min: [0, 0, 0], max: [4, 2.5, 3] } as any;
const mkCam = (id: string): any => ({ id, position: [r(0.1, 3.9), r(1.8, 2.45), r(0.1, 2.9)], yawDeg: r(-180, 180), pitchDeg: r(-80, 0), rollDeg: 0, vFovDeg: r(30, 100), imageW: 1280, imageH: 720 });
const mkProxies = () => Array.from({ length: Math.floor(r(0, 4)) }, (_, i) => { const x = r(0, 3), z = r(0, 2.2); return { id: 'p' + i, min: [x, 0, z], max: [x + r(0.2, 1), r(0.3, 2), z + r(0.2, 0.8)] }; }) as any[];
const bad: string[] = []; let n = 0, thrown: Record<string, number> = {};
for (let it = 0; it < 300; it++) {
  const proxies = mkProxies();
  const cams = [mkCam('a'), mkCam('b'), mkCam('c')];
  const base = { shell: SHELL, proxies, floorRect: { minX: 0, maxX: 4, minZ: 0, maxZ: 3 } as any, holes: [] as number[][] };
  try {
    const all = E.computeCoverage({ ...base, cameras: cams });
    const rev = E.computeCoverage({ ...base, cameras: [...cams].reverse() });
    if (JSON.stringify(all) !== JSON.stringify(rev)) bad.push(`it${it}: coverage depends on camera order`);
    const two = E.computeCoverage({ ...base, cameras: cams.slice(0, 2) });
    for (const k of ['floor', 'hand'] as const) if (all[k].seen < two[k].seen) bad.push(`it${it}: adding a camera lowered ${k}.seen ${two[k].seen}->${all[k].seen}`);
    for (const k of ['floor', 'hand'] as const) { const h = all[k]; if (h.seen + 0 > h.total || Math.abs(h.visiblePct + h.mutualBlindPct - 100) > 0.11) bad.push(`it${it}: ${k} pct sum ${h.visiblePct}+${h.mutualBlindPct}`); }
    n++;
  } catch (e: any) { thrown[e.code ?? e.constructor.name] = (thrown[e.code ?? e.constructor.name] ?? 0) + 1; }
  // observe: camera order and subject points
  try {
    const world = { shell: SHELL, proxies } as any;
    const fr = { floorPos: [r(0.2, 3.8), 0, r(0.2, 2.8)], handsWorld: [[r(0.2, 3.8), r(0.5, 1.4), r(0.2, 2.8)], [r(0.2, 3.8), r(0.5, 1.4), r(0.2, 2.8)]] } as any;
    const o1 = E.observe(world, cams, fr); const o2 = E.observe(world, [...cams].reverse(), fr);
    if (o1.observed !== o2.observed || o1.groupsSeen !== o2.groupsSeen || JSON.stringify(o1.handsSeen) !== JSON.stringify(o2.handsSeen)) bad.push(`it${it}: observe depends on camera order`);
    if (o1.hands.seen !== (o1.handsSeen[0] || o1.handsSeen[1])) bad.push(`it${it}: hands.seen ${o1.hands.seen} vs handsSeen ${o1.handsSeen}`);
    if (o1.observed !== (o1.groupsSeen >= 2)) bad.push(`it${it}: observed ${o1.observed} groupsSeen ${o1.groupsSeen}`);
    const g = (o1.head.seen ? 1 : 0) + (o1.torso.seen ? 1 : 0) + (o1.hands.seen ? 1 : 0);
    if (g !== o1.groupsSeen) bad.push(`it${it}: groupsSeen ${o1.groupsSeen} != flags ${g}`);
  } catch (e: any) { thrown['observe:' + (e.code ?? e.constructor.name)] = (thrown['observe:' + (e.code ?? e.constructor.name)] ?? 0) + 1; }
}
console.log('coverage ok runs', n, 'thrown', JSON.stringify(thrown));
console.log('violations', bad.length, JSON.stringify(bad.slice(0, 10)));
