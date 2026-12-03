// Throwaway adversarial probes (not part of the product). Run: node_modules\.bin\tsx.cmd reports\probes\probe1.ts
import * as E from '../../engine';
import { readFileSync } from 'node:fs';

const out: string[] = [];
const log = (s: string) => { out.push(s); console.log(s); };
function t(label: string, fn: () => unknown) {
  try {
    const r = fn();
    log(`${label} => ${JSON.stringify(r)}`);
  } catch (e: any) {
    log(`${label} => THROWS code=${e?.code ?? 'NO_CODE'} (${e?.constructor?.name}: ${String(e?.message).slice(0, 90)})`);
  }
}
const cam = (id: string, position: any, yawDeg: number, pitchDeg: number, vFovDeg: number, extra: any = {}) =>
  ({ id, position, yawDeg, pitchDeg, rollDeg: 0, vFovDeg, imageW: 1000, imageH: 1000, ...extra });
const SHELL = { min: [0, 0, 0], max: [4, 2.5, 3] };
const CAB = { id: 'cab', min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1] };
const W = { shell: SHELL, proxies: [CAB] } as any;
const A = cam('A', [2, 2, 0], 180, 0, 90);
const WIDE = cam('W', [2, 2, 0], 180, 0, 140);

log('## P1 visibility edges');
// ray through a single box corner (touch only): expect SEEN
t('P1a corner-only touch (cam (2,2,0) -> (1,0.4,1.8) via corner (1.5,1.2,0.9))', () => E.pointState(W, WIDE, [1, 0.4, 1.8]));
// point on the back face, ray enters through top/front: expect BLOCKED
t('P1b point on back face (2,0.5,1.1) from A', () => E.pointState(W, A, [2, 0.5, 1.1]));
// ray lying in top face plane y=1.2
t('P1c ray in top face plane', () => E.pointState(W, cam('T', [1, 1.2, 0], 180, 0, 90), [2, 1.2, 2]));
// ray 1e-10 below top face along its whole length (depth < EPS): contract says not strictly inside -> SEEN
t('P1d ray 1e-10 under top face (depth<EPS)', () => E.pointState(W, cam('T', [1, 1.2 - 1e-10, 0], 180, 0, 90), [2, 1.2 - 1e-10, 2]));
// same at 1e-8 (depth > EPS) -> BLOCKED
t('P1e ray 1e-8 under top face (depth>EPS)', () => E.pointState(W, cam('T', [1, 1.2 - 1e-8, 0], 180, 0, 90), [2, 1.2 - 1e-8, 2]));
// ray nearly in shared-face plane x=2.5 (within EPS) with slight tilt
t('P1f ray within 5e-10 of face x=2.5 inside cab', () => E.pointState({ shell: SHELL, proxies: [CAB] } as any, cam('E', [2.5 - 5e-10, 2, 0], 180, 0, 90), [2.5 - 4e-10, 0.5, 2]));
// camera sitting on shell wall
t('P1g camera on wall z=0 sees point', () => E.pointState(W, cam('W', [2, 2, 0], 180, 0, 90), [2, 1, 2]));
t('P1h camera at shell corner (0,0,0) yaw 180 point (1,1,1)', () => E.pointState(W, cam('K', [0, 0, 0], 180, 0, 90), [1, 1, 1]));
t('P1i point == camera pos', () => E.pointState(W, A, [2, 2, 0]));
t('P1j point at shell corner (4,2.5,3) from camera at (2,2,0)', () => E.pointState(W, A, [4, 2.5, 3]));
t('P1k point 1e-10 outside shell', () => E.pointState(W, A, [2, 1, 3 + 1e-10]));
t('P1l point 1e-8 outside shell', () => E.pointState(W, A, [2, 1, 3 + 1e-8]));
t('P1m camera 1e-10 outside shell', () => E.pointState(W, cam('X', [2, 2.5 + 1e-10, 0], 180, 0, 90), [2, 1, 2]));
t('P1n camera 1e-10 inside cab top (depth<EPS) allowed?', () => E.pointState(W, cam('X', [2, 1.2 - 1e-10, 1.0], 180, 0, 90), [2, 1, 2]));
t('P1o camera on cab face looking INTO cab, point behind (2,0.5,2)', () => E.pointState(W, cam('X', [2, 0.5, 0.9], 180, 0, 90), [2, 0.5, 2]));
t('P1p maxRange 0', () => E.pointState(W, { ...A, maxRange: 0 }, [2, 1, 2]));
t('P1q maxRange Infinity', () => E.pointState(W, { ...A, maxRange: Infinity }, [2, 1, 2]));
t('P1r point Infinity', () => E.pointState(W, A, [Infinity, 1, 2]));
t('P1s point as string array', () => E.pointState(W, A, ['2', 1, 2] as any));
t('P1t point length 2', () => E.pointState(W, A, [2, 1] as any));
t('P1u duplicate proxy id', () => E.pointState({ shell: SHELL, proxies: [CAB, CAB] } as any, A, [2, 1, 2]));
t('P1v proxy with both min and localMin', () => E.pointState({ shell: SHELL, proxies: [{ id: 'x', min: [0, 0, 0], max: [1, 1, 1], localMin: [0, 0, 0], localMax: [1, 1, 1], pivot: [0, 0, 0], rotYDeg: 0 }] } as any, A, [2, 1, 2]));
t('P1w shell min>max', () => E.pointState({ shell: { min: [0, 0, 0], max: [-1, 1, 1] }, proxies: [] } as any, A, [2, 1, 2]));
t('P1x camera null', () => E.pointState(W, null as any, [2, 1, 2]));
t('P1y world null', () => E.pointState(null as any, A, [2, 1, 2]));
t('P1z seenBy cameras not array', () => E.seenBy(W, 'A' as any, [2, 1, 2]));
t('P1aa two proxies same entry t (smallest id)', () => E.pointState({ shell: SHELL, proxies: [{ id: 'b', min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1] }, { id: 'a', min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1] }] } as any, A, [2, 0.5, 2]));
t('P1ab INSIDE two proxies overlap -> smallest id', () => E.pointState({ shell: SHELL, proxies: [{ id: 'b', min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1] }, { id: 'a', min: [1.5, 0, 0.9], max: [2.5, 1.2, 1.1] }] } as any, A, [2, 0.6, 1.0]));
t('P1ac cameras order cam10/cam2', () => E.seenBy(W, [cam('cam2', [2, 2, 0], 180, 0, 90), cam('cam10', [2, 2, 0.0], 180, 0, 90)], [2, 1, 2]));

log('## P2 door / hands inside wardrobe door (real data)');
const sceneJson = JSON.parse(readFileSync('data/scene/room-shell.json', 'utf8'));
const scenJson = JSON.parse(readFileSync('data/scenario/scenario.json', 'utf8'));
const scene = E.loadScene(sceneJson);
const scenario = E.loadScenario(scenJson);
const doorAt = (tMs: number) => E.poseOccluders(scene.occluders, scenario.occluders, tMs);
for (const tMs of [0, 7900, 12000]) {
  const d = doorAt(tMs)[0];
  log(`door t=${tMs} rot=${d.rotYDeg.toFixed(3)} pivot=${JSON.stringify(d.pivot)}`);
}
function worldOfLocal(p: any, l: number[]) {
  const r = (p.rotYDeg * Math.PI) / 180;
  return [p.pivot[0] + l[0] * Math.cos(r) + l[2] * Math.sin(r), p.pivot[1] + l[1], p.pivot[2] - l[0] * Math.sin(r) + l[2] * Math.cos(r)];
}
for (const tMs of [0, 7900, 12000]) {
  const d = doorAt(tMs)[0];
  const hand = worldOfLocal(d, [0.3, 1.0, -0.015]);
  const world = { shell: scene.shell, proxies: [...scene.proxies, d] } as any;
  t(`P2 hand inside door leaf, t=${tMs}`, () => E.pointState(world, scene.cameras.map((c: any) => c)[0], hand));
  const fr: any = { floorPos: [1.5, 0, 1.0], handsWorld: [hand, hand] };
  t(`P2 observe hands inside leaf t=${tMs}`, () => { const r = E.observe(world, scene.cameras, fr); return { hands: r.hands, hpc: r.handsPerCamera }; });
}
t('P2 runScenario real', () => { const r = E.runScenario(scene, scenario); return r.events.map((e: any) => [e.subjectId, e.type, e.startMs, e.endMs, e.occluderId]); });

log('## P3 runScenario input abuse');
const clone = () => ({ scene: E.loadScene(sceneJson), scenario: E.loadScenario(scenJson) });
{
  const { scene: s, scenario: sc } = clone();
  sc.scaleRef = { ...(sc.scaleRef as any), basis: 'MEASURED' };
  t('P3a wrong basis', () => E.runScenario(s, sc));
}
{
  const { scene: s, scenario: sc } = clone();
  (sc as any).scaleRef = undefined; t('P3b scenario no scaleRef', () => E.runScenario(s, sc));
  t('P3b2 scenario undefined', () => E.runScenario(s, undefined as any));
  t('P3b3 scene undefined', () => E.runScenario(undefined as any, sc));
}
{
  const { scene: s, scenario: sc } = clone();
  sc.subjects = [{ id: 'S', frames: [] }];
  t('P3c empty frames', () => E.runScenario(s, sc));
  (sc as any).subjects = undefined; t('P3c2 subjects undefined', () => E.runScenario(s, sc));
}
const mk = (frames: any[], extra: any = {}) => {
  const { scene: s, scenario: sc } = clone();
  Object.assign(sc, extra);
  sc.subjects = [{ id: 'S', frames }];
  return () => E.runScenario(s, sc);
};
const fr = (t0: any, pos: any = [1.5, 0, 1.0], hands: any = [[1.3, 0.9, 1], [1.7, 0.9, 1]]) => ({ t: t0, floorPos: pos, handsWorld: hands });
t('P3d unsorted t', mk([fr(0.1), fr(0.0)]));
t('P3e duplicate t', mk([fr(0.0), fr(0.0)]));
t('P3f t as string', mk([fr('0.0')]));
t('P3g t NaN', mk([fr(NaN)]));
t('P3h t missing', mk([{ floorPos: [1.5, 0, 1], handsWorld: [[1, 1, 1]] }]));
t('P3i frame null', mk([null]));
t('P3j floorPos NaN', mk([fr(0, [NaN, 0, 1])]));
t('P3k handsWorld missing', mk([{ t: 0, floorPos: [1.5, 0, 1] }]));
t('P3l hz 15 (dt 67) 4 frames at k/15', mk([0, 1 / 15, 2 / 15, 3 / 15].map((x) => fr(x)), { hz: 15 }));
t('P3m hz 7', mk([0, 1 / 7, 2 / 7, 3 / 7].map((x) => fr(x)), { hz: 7 }));
t('P3n hz 0', mk([fr(0)], { hz: 0 }));
t('P3o hz "10"', mk([fr(0)], { hz: '10' }));
t('P3p hz 3000', mk([fr(0)], { hz: 3000 }));
t('P3q hz Infinity', mk([fr(0)], { hz: Infinity }));
t('P3r subject id missing', () => { const { scene: s, scenario: sc } = clone(); sc.subjects = [{ frames: [fr(0), fr(0.1), fr(0.2), fr(0.3), fr(0.4)] } as any]; return E.runScenario(s, sc).events.length; });
t('P3s duplicate subject ids', () => { const { scene: s, scenario: sc } = clone(); sc.subjects = [{ id: 'S', frames: [fr(0)] }, { id: 'S', frames: [fr(0)] }]; return E.runScenario(s, sc).subjects.length; });
t('P3t subject entirely outside shell', mk([fr(0, [9, 0, 9]), fr(0.1, [9, 0, 9])]));
t('P3u floorPos y negative -0.03', mk([fr(0, [1.5, -0.03, 1.0])]));
t('P3v frame with extra huge gap (new span)', mk([fr(0), fr(5.0)]));
t('P3w camera outside + subject invalid -> which code?', () => { const { scene: s, scenario: sc } = clone(); (s.cameras[0] as any).position = [50, 2, 50]; sc.subjects = [{ id: 'S', frames: [{ t: 0, floorPos: [NaN, 0, 0], handsWorld: [[1, 1, 1]] } as any] }]; return E.runScenario(s, sc); });
t('P3x camera outside + hz missing -> which code?', () => { const { scene: s, scenario: sc } = clone(); (s.cameras[0] as any).position = [50, 2, 50]; delete (sc as any).hz; return E.runScenario(s, sc); });
t('P3y scene NaN camera, scale ok', () => { const { scene: s, scenario: sc } = clone(); (s.cameras[0] as any).position = [NaN, 2, 0]; return E.runScenario(s, sc); });
t('P3z scenario occluder keyframes unsorted', () => { const { scene: s, scenario: sc } = clone(); sc.occluders[0].keyframes = [{ t: 5, rotYDeg: 0 }, { t: 1, rotYDeg: 0 }]; return E.runScenario(s, sc); });
t('P3aa occluder keyframe rotYDeg NaN', () => { const { scene: s, scenario: sc } = clone(); sc.occluders[0].keyframes[2].rotYDeg = NaN; return E.runScenario(s, sc); });
t('P3ab scenario.occluders pivot differs from keyframe pos', () => { const { scene: s, scenario: sc } = clone(); sc.occluders[0].keyframes.forEach((k: any) => (k.pos = undefined)); return E.runScenario(s, sc).events.length; });

log('## P4 loaders');
t('P4a loadScene(null)', () => E.loadScene(null as any));
t('P4b loadScene({})', () => E.loadScene({} as any));
t('P4c cameras string', () => E.loadScene({ cameras: 'x' } as any));
t('P4d loadScenario(null)', () => E.loadScenario(null as any));
t('P4e loadScene camera w/o fovDeg', () => { const j = JSON.parse(JSON.stringify(sceneJson)); delete j.cameras[0].fovDeg; const s = E.loadScene(j); return E.runScenario(s, E.loadScenario(scenJson)).events.length; });
t('P4f loadScene resolution [1280, "720"]', () => { const j = JSON.parse(JSON.stringify(sceneJson)); j.cameras[0].resolution = [1280, '720']; const s = E.loadScene(j); return E.runScenario(s, E.loadScenario(scenJson)).events.length; });
t('P4g loadScene without shell', () => { const s = E.loadScene({ pointsTransform: sceneJson.pointsTransform } as any); return E.runScenario(s, E.loadScenario(scenJson)); });

log('## P5 gaps');
const smp = (tMs: number, over: any = {}) => ({ tMs, observed: true, handsSeen: true, handsMean: [1, 1, 1], floorPos: [1, 0, 1], handsPerCamera: [{ camId: 'A', distance: 2, state: 'SEEN', blockerId: null }], subjectPerCamera: [{ camId: 'A', distance: 2, state: 'SEEN', blockerId: null }], ...over });
const unseen = (tMs: number, over: any = {}) => smp(tMs, { handsSeen: false, observed: false, handsPerCamera: [{ camId: 'A', distance: 2, state: 'BLOCKED', blockerId: 'cab' }], subjectPerCamera: [{ camId: 'A', distance: 2, state: 'BLOCKED', blockerId: 'cab' }], ...over });
t('P5a entry null', () => E.detectEvents([smp(0, { handsPerCamera: [null] }), smp(100)] as any, {}));
t('P5b options null', () => E.detectEvents([smp(0), smp(100)] as any, null as any));
t('P5c BLOCKED with blockerId null (4 samples)', () => E.detectEvents([0, 100, 200, 300].map((x) => unseen(x, { handsPerCamera: [{ camId: 'A', distance: 2, state: 'BLOCKED', blockerId: null }] })) as any, { dtMs: 100 }).map((e: any) => e.occluderId));
t('P5d entry state typo', () => E.detectEvents([0, 100, 200, 300].map((x) => unseen(x, { handsPerCamera: [{ camId: 'A', distance: 2, state: 'blocked', blockerId: 'cab' }] })) as any, { dtMs: 100 }).map((e: any) => e.occluderId));
t('P5e distance NaN', () => E.detectEvents([0, 100, 200, 300].map((x) => unseen(x, { handsPerCamera: [{ camId: 'A', distance: NaN, state: 'BLOCKED', blockerId: 'cab' }] })) as any, { dtMs: 100 }).map((e: any) => e.occluderId));
t('P5f observed as number 1', () => E.detectEvents([smp(0, { observed: 1 }), smp(100)] as any, {}));
t('P5g options.dtMs 0', () => E.detectEvents([smp(0)] as any, { dtMs: 0 }));
t('P5h options.dtMs 100 but samples step 200', () => E.detectEvents([smp(0), smp(200)] as any, { dtMs: 100 }));
t('P5i negative tMs', () => E.detectEvents([unseen(-300), unseen(-200), unseen(-100), unseen(0)] as any, { dtMs: 100 }).length);
t('P5j gap pin uses handsMean of prev even if one hand unseen (documented)', () => E.detectEvents([smp(0, { handsMean: [1, 1, 1] }), unseen(100), unseen(200), unseen(300), unseen(400)] as any, { dtMs: 100 })[0].worldPin);
t('P5k samples with huge count 100k', () => { const a = Array.from({ length: 100000 }, (_, i) => smp(i * 100)); const t0 = Date.now(); const r = E.detectEvents(a as any, {}); return [r.length, Date.now() - t0]; });
t('P5l event type order sort with subjectId', () => E.detectEvents([0, 1, 2, 3].map((i) => unseen(i * 100)) as any, { dtMs: 100, subjectId: 'S' }).map((e: any) => e.type));
t('P5m pinPositions floorPos NaN', () => E.pinPositions([{ observed: true, floorPos: [NaN, 0, 0] as any }, { observed: false, floorPos: [0, 0, 0] as any }]));
t('P5n pinPositions null series', () => E.pinPositions(null as any));
t('P5o pinPositions observed non-boolean', () => E.pinPositions([{ observed: 'false' as any, floorPos: [1, 0, 1] }, { observed: false, floorPos: [0, 0, 0] }]));

log('## P6 observe');
const room = { shell: SHELL, proxies: [CAB] } as any;
t('P6a subject outside shell', () => { const r = E.observe(room, [A], { floorPos: [9, 0, 9], handsWorld: [[9, 1, 9]] } as any); return [r.observed, r.groupsSeen, r.handsPerCamera[0].state]; });
t('P6b camera outside + subject invalid', () => E.observe(room, [cam('X', [2, 3, 0], 180, 0, 90)], { handsWorld: [] } as any));
t('P6c no cameras', () => { const r = E.observe(room, [], { floorPos: [2, 0, 2], handsWorld: [[2, 1, 2]] } as any); return [r.observed, r.groupsSeen, r.handsPerCamera]; });
t('P6d frame null', () => E.observe(room, [A], null as any));
t('P6e headWorld NaN', () => E.observe(room, [A], { floorPos: [2, 0, 2], handsWorld: [[2, 1, 2]], headWorld: [NaN, 1, 1] } as any));
t('P6f floorPos.y=1 shifts head', () => E.observe(room, [A], { floorPos: [2, 1, 2], handsWorld: [[2, 1, 2]] } as any).head);
t('P6g one hand only seen=> hands group seen; which hand reported?', () => { const r: any = E.observe(room, [A], { floorPos: [2, 0, 2], handsWorld: [[1.9, 1.0, 2], [2.1, 0.5, 2]] } as any); return { hands: r.hands, keys: Object.keys(r) }; });
t('P6h summariseCamera tie', () => E.summariseCamera('A', [{ state: 'BLOCKED', blockerId: 'door', distance: 2 }, { state: 'BLOCKED', blockerId: 'cart', distance: 2 }] as any, 1.4142));
t('P6i summariseCamera #12', () => E.summariseCamera('A', [{ state: 'BLOCKED', blockerId: 'door', distance: 2.5 }, { state: 'INSIDE', blockerId: 'cart', distance: 2.0 }] as any, 2.136));
t('P6j summariseCamera #14', () => E.summariseCamera('A', [{ state: 'OUT_OF_FRAME', blockerId: null, distance: 2 }, { state: 'OUTSIDE_SHELL', blockerId: null, distance: 2 }] as any, 3));

log('## P7 coverage');
const roomS = { shell: { min: [0, 0, 0], max: [1, 2.5, 1] }, proxies: [] } as any;
const R1 = { minX: 0, maxX: 1, minZ: 0, maxZ: 1 };
t('P7a hole with NaN', () => { const r = E.computeCoverage(roomS, [], R1, [[0, 0, NaN, 0.5]]); return [r.floor.excludedHole, r.floor.total]; });
t('P7b hole reversed (min>max)', () => { const r = E.computeCoverage(roomS, [], R1, [[0.5, 0.5, 0, 0]]); return [r.floor.excludedHole, r.floor.total]; });
t('P7c hole length 3', () => { const r = E.computeCoverage(roomS, [], R1, [[0, 0, 0.5]] as any); return [r.floor.excludedHole, r.floor.total]; });
t('P7d holes not an array', () => { const r = E.computeCoverage(roomS, [], R1, 'x' as any); return [r.floor.excludedHole, r.floor.total]; });
t('P7e shell lower than 1.05 (max y 1.0)', () => { const r = E.computeCoverage({ shell: { min: [0, 0, 0], max: [1, 1.0, 1] }, proxies: [] } as any, [], R1, []); return [r.hand.total, r.hand.seen, r.hand.mutualBlindPct]; });
t('P7f cam sees hand plane outside shell?', () => { const r = E.computeCoverage({ shell: { min: [0, 0, 0], max: [1, 1.0, 1] }, proxies: [] } as any, [cam('A', [0.5, 0.9, 0.5], 0, -90, 120)], R1, []); return [r.floor.seen, r.hand.seen, r.hand.total]; });
t('P7g floorRect NaN', () => E.computeCoverage(roomS, [], { minX: NaN, maxX: 1, minZ: 0, maxZ: 1 } as any, []));
t('P7h floorRect undefined, floorOuter undefined', () => E.computeCoverage({ ...roomS } as any));
t('P7i floorRect huge 1000x1000 timing', () => { const t0 = Date.now(); try { E.computeCoverage({ shell: { min: [0, 0, 0], max: [1000, 2.5, 1000] }, proxies: [] } as any, [], { minX: 0, maxX: 1000, minZ: 0, maxZ: 1000 }, []); } catch (e: any) { return e.code; } return Date.now() - t0; });
t('P7j summarise(5,3)', () => E.summarise(5, 3));
t('P7k summarise(-1,3)', () => E.summarise(-1, 3));
t('P7l summarise(NaN,3)', () => E.summarise(NaN, 3));
t('P7m summarise(0,0)', () => E.summarise(0, 0));
t('P7n summarise(1.5,3)', () => E.summarise(1.5, 3));
t('P7o triangle floorOuter', () => E.computeCoverage({ shell: roomS.shell, floorOuter: [[0, 0], [1, 0], [0, 1]] } as any));
t('P7p floorOuter degenerate 4 identical corners', () => E.computeCoverage({ shell: roomS.shell, floorOuter: [[0, 0], [0, 0], [0, 0], [0, 0]] } as any));
t('P7q floorOuter rotated square', () => E.computeCoverage({ shell: roomS.shell, floorOuter: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]] } as any));
t('P7r floorOuter order self-crossing (bowtie) same 4 corners', () => E.computeCoverage({ shell: roomS.shell, floorOuter: [[0, 0], [1, 1], [1, 0], [0, 1]] } as any).floor.total);
t('P7s floorOuter L-shape 4 pts? 5 pts', () => E.computeCoverage({ shell: roomS.shell, floorOuter: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]] } as any));
t('P7t cameras param null', () => E.computeCoverage(roomS, null as any, R1, []));
t('P7u real coverage 2 cams door open at 100deg vs closed', () => {
  const cams = scene.cameras;
  const closed = E.computeCoverage({ shell: scene.shell, proxies: [...scene.proxies, ...doorAt(0)], cameras: cams, floorRect: scene.floorRect, holes: scene.holes } as any);
  const open = E.computeCoverage({ shell: scene.shell, proxies: [...scene.proxies, ...doorAt(8000)], cameras: cams, floorRect: scene.floorRect, holes: scene.holes } as any);
  return { closed: [closed.floor.seen, closed.floor.total, closed.hand.seen, closed.hand.total], open: [open.floor.seen, open.floor.total, open.hand.seen, open.hand.total] };
});

log('## P8 rounding brute force summarise(seen,total) vs exact rational half-up');
{
  let bad = 0; const ex: string[] = [];
  const halfUp = (num: bigint, den: bigint) => (2n * num + den) / (2n * den); // floor(num/den + 1/2) for positives
  for (let total = 1; total <= 400; total++) {
    for (let seen = 0; seen <= total; seen++) {
      const r = E.summarise(seen, total);
      const vis = Number(halfUp(BigInt(1000 * seen), BigInt(total))) / 10;
      const blind = Number(halfUp(BigInt(1000 * (total - seen)), BigInt(total))) / 10;
      // area = (total-seen)/16 to 2 decimals half up
      const area = Number(halfUp(BigInt((total - seen) * 100), 16n)) / 100;
      if (r.visiblePct !== vis || r.mutualBlindPct !== blind || r.mutualBlindAreaM2 !== area) { bad++; if (ex.length < 6) ex.push(`seen=${seen} total=${total} engine=${JSON.stringify(r)} exact=${vis}/${blind}/${area}`); }
    }
  }
  log(`P8 mismatches: ${bad}`); ex.forEach((x) => log('  ' + x));
}

log('## P9 peel');
const LP = { position: [4, 2, 0], yawDeg: 0, pitchDeg: -30 };
const PIV = [4, 2 - 4 * Math.sin((30 * Math.PI) / 180), -4 * Math.cos((30 * Math.PI) / 180)];
const cfg = (rm = false) => ({ lockedPose: LP, pivot: PIV, reducedMotion: rm }) as any;
const st0 = E.createPeel(cfg());
t('P9a createPeel(null)', () => E.createPeel(null as any));
t('P9b createPeel pivot NaN', () => E.createPeel({ ...cfg(), pivot: [NaN, 0, 0] }));
t('P9c createPeel pitch +90 pivot straight up', () => E.createPeel({ lockedPose: { position: [0, 1, 0], yawDeg: 0, pitchDeg: 90 }, pivot: [0, 5, 0], reducedMotion: false }));
t('P9d unknown event', () => E.step(st0, { type: 'foo', tMs: 1 } as any));
t('P9e event null', () => E.step(st0, null as any));
t('P9f contextmenu tMs NaN then ticks', () => { let r: any = E.step(st0, { type: 'contextmenu', tMs: NaN, wasPlaying: true } as any); r = E.step(r.state, { type: 'tick', tMs: 99999 }); return [r.state.name, r.pose]; });
t('P9g tick tMs NaN while PEELING', () => { let r: any = E.step(st0, { type: 'contextmenu', tMs: 1000, wasPlaying: true }); r = E.step(r.state, { type: 'tick', tMs: NaN } as any); return [r.state.name, r.pose.position]; });
t('P9h tick tMs undefined while PEELING', () => { let r: any = E.step(st0, { type: 'contextmenu', tMs: 1000, wasPlaying: true }); r = E.step(r.state, { type: 'tick' } as any); return [r.state.name, r.pose.position]; });
t('P9i tMs float 1000.5', () => { let r: any = E.step(st0, { type: 'contextmenu', tMs: 1000.5, wasPlaying: true }); return r.state.startMs; });
t('P9j orbitEnd pose missing in FREE', () => { let r: any = E.step(st0, { type: 'contextmenu', tMs: 0, wasPlaying: true }); r = E.step(r.state, { type: 'tick', tMs: 350 }); return E.step(r.state, { type: 'orbitEnd' } as any); });
t('P9k orbitEnd NaN pose then Esc', () => { let r: any = E.step(st0, { type: 'contextmenu', tMs: 0, wasPlaying: true }); r = E.step(r.state, { type: 'tick', tMs: 350 }); r = E.step(r.state, { type: 'orbitEnd', pose: { position: [NaN, 0, 0], yawDeg: 0, pitchDeg: 0 } }); r = E.step(r.state, { type: 'escape', tMs: 400 }); return r.pose; });
t('P9l state after JSON roundtrip', () => E.step(JSON.parse(JSON.stringify(st0)), { type: 'tick', tMs: 1 }));
t('P9m state spread {...st}', () => E.step({ ...st0 } as any, { type: 'tick', tMs: 1 }));
t('P9n structuredClone(state)', () => E.step(structuredClone(st0) as any, { type: 'tick', tMs: 1 }));
t('P9o state null', () => E.step(null as any, { type: 'tick', tMs: 1 }));
t('P9p wasPlaying undefined in contextmenu', () => { let r: any = E.step(st0, { type: 'contextmenu', tMs: 0 } as any); r = E.step(r.state, { type: 'tick', tMs: 350 }); r = E.step(r.state, { type: 'escape', tMs: 400 }); r = E.step(r.state, { type: 'tick', tMs: 700 }); return r.actions; });
t('P9q reducedMotion string "false"', () => { const r: any = E.step(E.createPeel({ ...cfg(), reducedMotion: 'false' } as any), { type: 'contextmenu', tMs: 0, wasPlaying: true }); return r.state.name; });
t('P9r purity: frozen state + event', () => { const s = E.createPeel(cfg()); Object.freeze(s); const ev = Object.freeze({ type: 'contextmenu', tMs: 5, wasPlaying: true }); return E.step(s, ev as any).state.name; });
t('P9s state mutation check', () => { const s: any = E.createPeel(cfg()); const a = JSON.stringify(s); E.step(s, { type: 'contextmenu', tMs: 5, wasPlaying: true }); return JSON.stringify(s) === a; });
t('P9t config mutation after create leaks', () => { const c = cfg(); const s: any = E.createPeel(c); c.reducedMotion = true; return E.step(s, { type: 'contextmenu', tMs: 0, wasPlaying: true }).state.name; });
t('P9u tick in LOCKED returns pose copy (aliasing)', () => { const s: any = E.createPeel(cfg()); const r: any = E.step(s, { type: 'tick', tMs: 1 }); r.pose.position[0] = 99; return LP.position[0]; });
t('P9v contextmenu during RETURNING after >=300ms elapsed (time rule first)', () => { let r: any = E.step(st0, { type: 'contextmenu', tMs: 0, wasPlaying: true }); r = E.step(r.state, { type: 'escape', tMs: 100 }); r = E.step(r.state, { type: 'contextmenu', tMs: 500, wasPlaying: false }); return [r.state.name, r.actions]; });
t('P9w pivot at exactly 1deg+1e-12', () => { const o = [0, 1.5, 0]; const a = ((1 + 1e-12) * Math.PI) / 180; return E.createPeel({ lockedPose: { position: o, yawDeg: 0, pitchDeg: 0 }, pivot: [-4 * Math.sin(a), 1.5, -4 * Math.cos(a)], reducedMotion: false } as any).name; });

log('## P10 scale guard');
t('P10a basis number', () => E.checkScale({ scaleRef: { factorApplied: 1, basis: 5 } } as any, { scaleRef: { factorApplied: 1, basis: 5 } } as any));
t('P10b factor Infinity', () => E.checkScale({ scaleRef: { factorApplied: Infinity, basis: 'G' } } as any, { scaleRef: { factorApplied: Infinity, basis: 'G' } } as any));
t('P10c scene.scale string', () => E.checkScale({ scaleRef: { factorApplied: 1, basis: 'G' }, scale: '1' } as any, { scaleRef: { factorApplied: 1, basis: 'G' } } as any));
t('P10d scene.scale null (ignored?)', () => E.checkScale({ scaleRef: { factorApplied: 1, basis: 'G' }, scale: null } as any, { scaleRef: { factorApplied: 1, basis: 'G' } } as any));
t('P10e scaleRef array', () => E.checkScale({ scaleRef: [] } as any, { scaleRef: [] } as any));
t('P10f scaleRef string', () => E.checkScale({ scaleRef: 'x' } as any, { scaleRef: 'x' } as any));
t('P10g scene invalid, scenario missing -> MISSING first', () => E.checkScale({ scaleRef: { factorApplied: -1, basis: 'G' } } as any, {} as any));
t('P10h case-different basis', () => E.checkScale({ scaleRef: { factorApplied: 1, basis: 'guess' } } as any, { scaleRef: { factorApplied: 1, basis: 'GUESS' } } as any));
t('P10i -0 vs 0 factor', () => E.checkScale({ scaleRef: { factorApplied: -0, basis: 'G' } } as any, { scaleRef: { factorApplied: -0, basis: 'G' } } as any));

import { writeFileSync } from 'node:fs';
writeFileSync('reports/probes/probe1.out.txt', out.join('\n'));
