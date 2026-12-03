// Smoke run on the real data. Not a test. Writes reports/engine-smoke.md.
// Node-only script (reads files), so it lives in scripts/, not in engine/ (fix 3 F20). Run from the project root.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { loadScene, loadScenario, runScenario, computeCoverage, occluderProxy } from '../engine/index';

const scene = loadScene(JSON.parse(readFileSync('data/scene/room-shell.json', 'utf8')));
const scenario = loadScenario(JSON.parse(readFileSync('data/scenario/scenario.json', 'utf8')));
const t0 = Date.now();
const res = runScenario(scene, scenario);
const ms = Date.now() - t0;
const label = (id: string) => scenario.subjects.find((s) => s.id === id)?.label ?? id;
const camName = (id: string | null) => (id === null ? 'none' : (JSON.parse(readFileSync('data/scene/room-shell.json', 'utf8')).cameras.find((c: { id: string }) => c.id === id)?.label ?? id));

const f = (ms: number) => (ms / 1000).toFixed(1) + ' s';
const lines: string[] = [];
lines.push('# Engine smoke run (not a test)', '');
lines.push('Real files: `data/scene/room-shell.json`, `data/scenario/scenario.json`. Views are renders of the room scan; scale is a GUESS (+/-20%).');
lines.push(`Run time: ${ms} ms. Subjects: ${res.subjects.map((s) => `${label(s.id)} (${s.spans.length} span(s), ${s.spans.reduce((n, p) => n + p.frames.length, 0)} frames)`).join(', ')}.`, '');
lines.push('## Events', '');
lines.push('| Subject | Type | Start | End | Duration | Blocker | Last seen by | Last seen at | Pin (last seen position) | Open ended |');
lines.push('|---|---|---|---|---|---|---|---|---|---|');
for (const e of res.events) {
  lines.push(
    `| ${label(e.subjectId as string)} | ${e.type} | ${f(e.startMs)} | ${f(e.endMs)} | ${(e.durationMs / 1000).toFixed(1)} s | ${e.occluderId} | ${camName(e.lastObservedCam)} | ${e.lastObservedMs === null ? 'none' : f(e.lastObservedMs)} | ${e.worldPin ? '(' + e.worldPin.map((v) => v.toFixed(2)).join(', ') + ') m' : 'position unknown'} | ${e.openEnded} |`,
  );
}
if (res.events.length === 0) lines.push('| (none) | | | | | | | | | |');

lines.push('', '## Observed per subject', '');
for (const s of res.subjects) {
  for (const sp of s.spans) {
    const obs = sp.frames.filter((x) => x.observed).length;
    lines.push(`- ${label(s.id)}: ${f(sp.frames[0].tMs)} to ${f(sp.frames[sp.frames.length - 1].tMs)}, ${obs}/${sp.frames.length} frames observed.`);
  }
}

const cov = computeCoverage({
  ...scene,
  proxies: [...scene.proxies, ...scene.occluders.map((o) => occluderProxy(o, undefined, 0))],
});
lines.push('', '## Coverage, door closed (0.25 m grid, 2 cameras)', '', '```json', JSON.stringify(cov, null, 1), '```', '');
lines.push('Note: the 5 cm numbers in `data/scene/README.md` are a different grid. Not compared.', '');
lines.push('Engine output only. Not checked against an independent geometry script. Beat times in the scenario README are claims.', '');

mkdirSync('reports', { recursive: true });
writeFileSync('reports/engine-smoke.md', lines.join('\n'));
console.log(lines.join('\n'));
