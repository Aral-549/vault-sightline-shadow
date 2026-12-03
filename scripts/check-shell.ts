// Loads a room shell with the engine loader and runs the real scenario on it. Not a test.
// Run from the project root:  npx tsx scripts/check-shell.ts data/scene/generated/room-shell.json
import { readFileSync } from 'node:fs';
import { loadScene, loadScenario, runScenario } from '../engine/index';

const path = process.argv[2] ?? 'data/scene/generated/room-shell.json';
const scene = loadScene(JSON.parse(readFileSync(path, 'utf8')));
let scenario = loadScenario(JSON.parse(readFileSync('data/scenario/scenario.json', 'utf8')));
let note = 'real scenario';
try {
  runScenario(scene, scenario);
} catch (e) {
  const err = e as { code?: string; message?: string };
  if (err.code !== 'OCCLUDER_INVALID') throw e;
  // The engine refused with its contract code. Retry on an in-memory copy without scenario occluders (files untouched).
  note = `real scenario REFUSED with ${err.code} (${err.message}); retried with scenario.occluders = [] in memory`;
  scenario = { ...scenario, occluders: [] };
}
const res = runScenario(scene, scenario);
console.log(
  JSON.stringify({
    path,
    note,
    shellMax: scene.shell.max,
    proxies: scene.proxies.length,
    occluders: scene.occluders.length,
    cameras: scene.cameras.length,
    events: res.events.length,
    subjects: res.subjects.map((s) => ({ id: s.id, frames: s.spans.reduce((n, p) => n + p.frames.length, 0), outsideRoom: s.outsideRoom.length })),
  }),
);
