// Throwaway: do the BUGLOG regression case ids exist as real tests? Run: node reports/probes/cases.mjs
import { readdirSync, readFileSync } from 'node:fs';
const all = new Set(); const todo = [];
for (const f of readdirSync('tests/golden').filter((x) => x.endsWith('.test.ts'))) {
  const src = readFileSync('tests/golden/' + f, 'utf8');
  for (const m of src.matchAll(/(test|it)(\.todo|\.skip)?\(\s*["'`](CON-[A-Z]+ #[A-Za-z0-9]+)/g)) { all.add(m[3]); if (m[2]) todo.push(f + ' ' + m[3]); }
}
const R = (p, a, b) => Array.from({ length: b - a + 1 }, (_, i) => `CON-${p} #${a + i}`);
const need = {
  F1: ['13a', '13b', '13c', '13d', '13e', '13f'].map((x) => 'CON-RUN #' + x).concat(R('GAP', 51, 55)),
  F2: R('OBS', 11, 14), F3: ['CON-RUN #14', ...R('GAP', 38, 41), 'CON-OBS #29', 'CON-OBS #30'],
  F4: [...R('COV', 23, 26), 'CON-COV #41'], F5: R('VIS', 48, 49),
  F6: ['CON-OBS #24', 'CON-RUN #15', 'CON-RUN #22', ...R('COV', 40, 44), 'CON-VIS #60', 'CON-VIS #63'],
  F7: R('GAP', 42, 44), F8: [...R('GAP', 45, 48), ...R('OBS', 25, 27)], F9: [...R('COV', 27, 29), 'CON-COV #43', 'CON-COV #44'],
  F10: R('COV', 30, 35), F11: R('COV', 36, 37), F12: [...['L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10'].map((x) => 'CON-RUN #' + x), ...R('VIS', 61, 63)],
  F13: [...R('PEEL', 27, 30), ...R('PEEL', 32, 38)], F14: ['CON-PEEL #31', ...R('PEEL', 38, 40)], F15: R('VIS', 50, 51),
  F16: R('RUN', 16, 21), F17: ['CON-VIS #52', 'CON-VIS #54'], F18: R('GAP', 49, 50), F21: ['CON-VIS #53'],
};
for (const [k, v] of Object.entries(need)) console.log(k, 'missing:', v.filter((x) => !all.has(x)).join(', ') || 'none');
console.log('todo/skip:', todo.length ? todo.join('; ') : 'none', '| total ids', all.size);
