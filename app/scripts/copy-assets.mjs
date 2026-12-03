// Copies the room scan, room shell and (if present) scenario into public/ so the build is offline.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '..');
const pub = resolve(app, 'public');
mkdirSync(pub, { recursive: true });
const jobs = [
  ['room-scan/points.bin', 'points.bin', true],
  ['data/scene/room-shell.json', 'room-shell.json', true],
  ['data/scenario/scenario.json', 'scenario.json', false],
];
for (const [from, to, required] of jobs) {
  const src = resolve(root, from);
  if (existsSync(src)) { copyFileSync(src, resolve(pub, to)); console.log('copied', from); }
  else if (required) { console.error('MISSING required', from); process.exit(1); }
  else console.log('skipped (absent)', from);
}
