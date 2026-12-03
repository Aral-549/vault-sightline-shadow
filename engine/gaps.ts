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

function validate(samples: GapSample[], options: DetectOptions): number {
  if (!Array.isArray(samples)) return bad('samples is not a list');
  let dt = options.dtMs;
  if (dt !== undefined && !(Number.isInteger(dt) && dt > 0)) bad('dtMs');
  if (samples.length === 0) return dt ?? 0;
  samples.forEach((s, i) => {
    if (!s || !Number.isInteger(s.tMs)) bad(`sample ${i}: tMs must be an integer`);
    if (typeof s.observed !== 'boolean' || typeof s.handsSeen !== 'boolean') bad(`sample ${i}: flags`);
    if (!isVec3(s.handsMean) || !isVec3(s.floorPos)) bad(`sample ${i}: handsMean/floorPos`);
    if (!Array.isArray(s.handsPerCamera) || !Array.isArray(s.subjectPerCamera)) bad(`sample ${i}: per-camera lists`);
    if (s.handsSeen !== s.handsPerCamera.some((e) => e.state === 'SEEN')) bad(`sample ${i}: handsSeen mismatch`);
    if (i > 0 && !(s.tMs > samples[i - 1].tMs)) bad(`sample ${i}: tMs not increasing`);
  });
  if (dt === undefined) {
    if (samples.length < 2) bad('one sample needs options.dtMs');
    dt = samples[1].tMs - samples[0].tMs;
  }
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].tMs - samples[i - 1].tMs !== dt) bad(`sample ${i}: step is not ${dt} ms`);
  }
  if (!isFiniteNum(dt) || dt <= 0) bad('dtMs');
  return dt;
}

/** Blocker of one sample: nearest BLOCKED/INSIDE entry (tie: smallest camId), else NO_COVERAGE. */
function attribution(entries: CameraEntry[]): string {
  let best: CameraEntry | null = null;
  for (const e of entries) {
    if (e.state !== 'BLOCKED' && e.state !== 'INSIDE') continue;
    if (
      best === null ||
      e.distance < best.distance ||
      (e.distance === best.distance && e.camId < best.camId)
    ) {
      best = e;
    }
  }
  return best && best.blockerId !== null ? best.blockerId : NO_COVERAGE;
}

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
    const first = samples[i], last = samples[j];
    const durationMs = last.tMs - first.tMs + dt;
    if (durationMs >= MIN_GAP_MS) {
      const prev = i > 0 ? samples[i - 1] : null;
      let cam: string | null = null;
      if (prev) {
        const ids = entries(prev).filter((e) => e.state === 'SEEN').map((e) => e.camId).sort();
        cam = ids.length ? ids[0] : null;
      }
      out.push({
        type,
        subjectId,
        startMs: first.tMs,
        endMs: last.tMs + dt,
        durationMs,
        occluderId: mode(samples.slice(i, j + 1).map((s) => attribution(entries(s)))),
        worldPin: prev ? ([...(gap ? prev.handsMean : prev.floorPos)] as Vec3) : null,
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
  const c = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...events].sort(
    (a, b) => a.startMs - b.startMs || c(a.type, b.type) || c(a.subjectId ?? '', b.subjectId ?? ''),
  );
}
