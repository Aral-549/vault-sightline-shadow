import { EPS } from './camera';
import { EngineError, isFiniteNum, isVec3 } from './errors';
import type { CameraEntry } from './observed';
import type { Vec3 } from './types';

export const MIN_GAP_MS = 400;
export const NO_COVERAGE = 'NO_COVERAGE';

export type EventType = 'BLIND_SPOT_GAP' | 'SUBJECT_UNOBSERVED';

export interface GapSample {
  tMs: number;
  observed: boolean;
  handsSeen: boolean;
  handsMean: Vec3;
  /** Optional (F3). With handsSeenEach the gap pin uses only the hands that were seen. */
  handsWorld?: Vec3[];
  handsSeenEach?: boolean[];
  floorPos: Vec3;
  handsPerCamera: CameraEntry[];
  subjectPerCamera: CameraEntry[];
}

export interface GapEvent {
  type: EventType;
  subjectId?: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  occluderId: string;
  worldPin: Vec3 | null;
  lastObservedCam: string | null;
  lastObservedMs: number | null;
  openEnded: boolean;
}

export interface DetectOptions {
  dtMs?: number;
  subjectId?: string;
}

const bad = (m: string): never => {
  throw new EngineError('SAMPLES_INVALID', m);
};

const STATES = ['SEEN', 'BLOCKED', 'INSIDE', 'OUT_OF_FRAME'];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkEntries(list: unknown, where: string): void {
  if (!Array.isArray(list)) bad(`${where}: not a list`);
  (list as unknown[]).forEach((e, k) => {
    if (!isObj(e)) return bad(`${where}[${k}]: not an object`);
    if (typeof e.camId !== 'string' || e.camId === '') bad(`${where}[${k}]: camId`);
    if (typeof e.state !== 'string' || !STATES.includes(e.state)) bad(`${where}[${k}]: state`);
    if (!isFiniteNum(e.distance) || e.distance < 0) bad(`${where}[${k}]: distance`);
    if ((e.state === 'BLOCKED' || e.state === 'INSIDE') && (typeof e.blockerId !== 'string' || e.blockerId === '')) {
      bad(`${where}[${k}]: blockerId`);
    }
  });
}

/** Returns the period (may be fractional). F1: a step is valid when |step - dt| < 1 ms. */
function validate(samples: GapSample[], options: DetectOptions): number {
  if (!Array.isArray(samples)) return bad('samples is not a list');
  if (options !== undefined && options !== null && !isObj(options)) bad('options');
  let dt = options?.dtMs;
  if (dt !== undefined && !(isFiniteNum(dt) && dt > 0)) bad('dtMs');
  if (samples.length === 0) return dt ?? 0;
  samples.forEach((s, i) => {
    if (!isObj(s) || !Number.isInteger(s.tMs)) bad(`sample ${i}: tMs must be an integer`);
    if (typeof s.observed !== 'boolean' || typeof s.handsSeen !== 'boolean') bad(`sample ${i}: flags`);
    if (!isVec3(s.handsMean) || !isVec3(s.floorPos)) bad(`sample ${i}: handsMean/floorPos`);
    checkEntries(s.handsPerCamera, `sample ${i}: handsPerCamera`);
    checkEntries(s.subjectPerCamera, `sample ${i}: subjectPerCamera`);
    if (s.handsSeen !== s.handsPerCamera.some((e) => e.state === 'SEEN')) bad(`sample ${i}: handsSeen mismatch`);
    if (s.handsSeenEach !== undefined) {
      const each = s.handsSeenEach as unknown;
      const hw = s.handsWorld as unknown;
      if (!Array.isArray(each) || each.length < 1 || each.length > 2 || !each.every((b) => typeof b === 'boolean')) {
        bad(`sample ${i}: handsSeenEach`);
      }
      if (!Array.isArray(hw) || hw.length !== (each as unknown[]).length || !hw.every(isVec3)) bad(`sample ${i}: handsWorld`);
      if ((each as boolean[]).some(Boolean) !== s.handsSeen) bad(`sample ${i}: handsSeenEach mismatch`);
    }
    if (i > 0 && !(s.tMs > samples[i - 1].tMs)) bad(`sample ${i}: tMs not increasing`);
  });
  if (dt === undefined) {
    if (samples.length < 2) bad('one sample needs options.dtMs');
    dt = samples[1].tMs - samples[0].tMs;
  }
  for (let i = 1; i < samples.length; i++) {
    if (!(Math.abs(samples[i].tMs - samples[i - 1].tMs - dt) < 1)) bad(`sample ${i}: step is not ${dt} ms`);
  }
  return dt;
}

/** Blocker of one sample: nearest BLOCKED/INSIDE entry (tie within EPS: smallest camId), else NO_COVERAGE. */
function attribution(entries: CameraEntry[]): string {
  let best: CameraEntry | null = null;
  for (const e of entries) {
    if (e.state !== 'BLOCKED' && e.state !== 'INSIDE') continue;
    if (
      best === null ||
      e.distance < best.distance - EPS ||
      (Math.abs(e.distance - best.distance) <= EPS && e.camId < best.camId)
    ) {
      best = e;
    }
  }
  return best && best.blockerId !== null ? best.blockerId : NO_COVERAGE;
}

/** Pin of a gap: mean of the hands seen at the last seen sample (F3). Without per-hand fields: handsMean. */
function handsPin(s: GapSample): Vec3 {
  if (!s.handsWorld || !s.handsSeenEach) return [...s.handsMean] as Vec3;
  const seen = s.handsWorld.filter((_, i) => (s.handsSeenEach as boolean[])[i]);
  return [
    seen.reduce((a, p) => a + p[0], 0) / seen.length,
    seen.reduce((a, p) => a + p[1], 0) / seen.length,
    seen.reduce((a, p) => a + p[2], 0) / seen.length,
  ];
}
const cmpId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function mode(values: string[]): string {
  const count = new Map<string, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  let best = values[0], bestN = 0;
  for (const v of values) {
    const n = count.get(v) as number;
    if (n > bestN) {
      best = v;
      bestN = n;
    }
  }
  return best;
}

function runs(
  samples: GapSample[],
  dt: number,
  type: EventType,
  subjectId: string | undefined,
): GapEvent[] {
  const gap = type === 'BLIND_SPOT_GAP';
  const flag = (s: GapSample): boolean => (gap ? s.handsSeen : s.observed);
  const entries = (s: GapSample): CameraEntry[] => (gap ? s.handsPerCamera : s.subjectPerCamera);
  const out: GapEvent[] = [];
  let i = 0;
  while (i < samples.length) {
    if (flag(samples[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < samples.length && !flag(samples[j + 1])) j++;
    const first = samples[i];
    const durationMs = (j - i + 1) * dt; // n x dt, never summed in a loop (F1)
    if (durationMs >= MIN_GAP_MS - EPS) {
      const prev = i > 0 ? samples[i - 1] : null;
      let cam: string | null = null;
      if (prev) {
        const ids = entries(prev).filter((e) => e.state === 'SEEN').map((e) => e.camId).sort(cmpId);
        cam = ids.length ? ids[0] : null;
      }
      out.push({
        type,
        subjectId,
        startMs: first.tMs,
        endMs: j === samples.length - 1 ? first.tMs + durationMs : samples[j + 1].tMs,
        durationMs,
        occluderId: mode(samples.slice(i, j + 1).map((s) => attribution(entries(s)))),
        worldPin: prev ? (gap ? handsPin(prev) : ([...prev.floorPos] as Vec3)) : null,
        lastObservedCam: cam,
        lastObservedMs: prev ? prev.tMs : null,
        openEnded: j === samples.length - 1,
      });
    }
    i = j + 1;
  }
  return out;
}

export function detectEvents(samples: GapSample[], options: DetectOptions = {}): GapEvent[] {
  options = options ?? {};
  const dt = validate(samples, options);
  if (samples.length === 0) return [];
  const events = [
    ...runs(samples, dt, 'BLIND_SPOT_GAP', options.subjectId),
    ...runs(samples, dt, 'SUBJECT_UNOBSERVED', options.subjectId),
  ];
  return sortEvents(events);
}

/** startMs, then type, then subjectId (code-point order). */
export function sortEvents<T extends { startMs: number; type: string; subjectId?: string }>(events: T[]): T[] {
  const c = cmpId;
  return [...events].sort(
    (a, b) => a.startMs - b.startMs || c(a.type, b.type) || c(a.subjectId ?? '', b.subjectId ?? ''),
  );
}
