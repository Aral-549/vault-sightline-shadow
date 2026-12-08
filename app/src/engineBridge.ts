// The one place the app talks to engine/. Everything here only converts data and calls engine functions.
// No visibility rule is written here. An engine error is kept as an error: it is never shown as "not visible" or "0 %".
import {
  EngineError, checkPlacement, computeCoverage, evaluateHumanSightline, insideAnyProxy, loadScenario, loadScene,
  observeObjectsAt, occluderProxy, pointStatePrepared, prepareProxies, probeDummyCctv, runScenario, stepDummyPos, validateCameras,
  type CoverageResult, type GapEvent, type HumanObserver, type HumanSightlineResult, type HumanTarget,
  type ObservedResult, type OrientedProxy, type PreparedProxy, type RunResult, type Scenario, type Scene,
  type StepDummyResult, type TrackedObject, type TrackedObjectState,
} from '@engine';

type Vec3 = [number, number, number];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

export interface EngineErr { code: string; message: string }
export const toErr = (e: unknown): EngineErr =>
  e instanceof EngineError ? { code: e.code, message: e.message } : { code: 'APP_ERROR', message: String(e) };

/** One plain sentence part for an engine error, without the code. Camera ids become camera labels. */
export function plainReason(e: EngineErr, cams: { id: string; label: string }[]): string {
  const detail = e.message.replace(new RegExp(`^${e.code}:?\\s*`), '').trim();
  const cam = cams.find((c) => detail === c.id || detail.startsWith(`${c.id} `) || detail.startsWith(`${c.id}:`))?.label ?? (detail || 'A camera');
  switch (e.code) {
    case 'CAMERA_OUTSIDE_SHELL': return `${cam} is outside the room`;
    case 'CAMERA_INSIDE_OCCLUDER': return `${cam} is inside a box`;
    case 'CAMERA_INVALID': return `${cam}: the camera values are not valid`;
    case 'SCALE_MISMATCH': return 'the scene and the scenario use different scale references';
    case 'SCALE_MISSING': return 'a scale reference is missing in the scene or the scenario';
    case 'SCALE_INVALID': return 'a scale reference is not valid';
    default: return `the engine rejected the data${detail ? `: ${detail}` : ''}`;
  }
}

export const CELL = 0.025; // m, shadow texture cell (the engine coverage grid is 0.25 m and is separate)

export interface Surface {
  id: string;
  origin: Vec3; u: Vec3; v: Vec3; normal: Vec3;
  nu: number; nv: number;
  sampleLift: number; drawLift: number;
}

export interface Shadow { data: Uint8Array; nu: number; nv: number; unseen: number; total: number }

export interface FrameInfo {
  tMs: number; observed: boolean; head: boolean; torso: boolean; handsSeen: [boolean, boolean]; floorPos: Vec3; pin: Vec3 | null;
}

export type SubjectState =
  | { kind: 'seen'; head: boolean; torso: boolean; handsSeen: [boolean, boolean] }
  | { kind: 'unseen'; pin: Vec3 | null }
  | { kind: 'absent' };

export interface SubjectPose {
  observed: boolean;
  headSeen: boolean;
  torsoSeen: boolean;
  handsSeen: boolean[];
  floorPos: Vec3;
  headYawDeg: number;
  headPitchDeg: number;
  handsWorld: Vec3[];
}

export type { HumanObserver, HumanSightlineResult, HumanTarget, ObservedResult, StepDummyResult, TrackedObject, TrackedObjectState };

const HATCH = Math.round(0.25 / CELL);   // hatch period stays 0.25 m whatever the cell size
const cells = (len: number) => Math.max(1, Math.round(len / CELL));

export class EngineModel {
  scene: Scene;
  scenario: Scenario | null;
  run: RunResult | null = null;
  runError: EngineErr | null = null;
  dtMs = 100;
  frames = new Map<string, FrameInfo[]>();
  surfaces: Surface[];
  private cams: ReturnType<typeof validateCameras>;
  private fixed: PreparedProxy[];
  private cache = new Map<number, PreparedProxy[]>();
  private scenOccs;

  /** Throws EngineError for a bad scene or camera (CAMERA_INVALID, CAMERA_OUTSIDE_SHELL, ...). */
  constructor(shellJson: Json, scenarioJson: Json | null, cameras: Json[]) {
    this.scene = loadScene({ ...shellJson, cameras });
    this.scenario = scenarioJson ? loadScenario(scenarioJson) : null;
    this.cams = validateCameras(this.scene.cameras);
    this.fixed = prepareProxies(this.scene.proxies);
    // Without a scenario the shell's own placeholder door keyframes are used (looks only).
    this.scenOccs = this.scenario?.occluders ?? this.scene.occluders.map((o) => ({ id: o.id, pivot: o.shellPivot, keyframes: o.keyframes ?? [] }));
    this.surfaces = this.makeSurfaces();
    // Placement check at t = 0 so a bad camera is reported now, with its code.
    checkPlacement(this.cams, this.scene.shell, this.proxiesAt(0));
    if (this.scenario) this.runAll();
  }

  private runAll() {
    try {
      this.run = runScenario(this.scene, this.scenario as Scenario);
    } catch (e) {
      this.runError = toErr(e); // for example SCALE_MISMATCH: no subject is drawn at all
      return;
    }
    this.dtMs = 1000 / (this.scenario?.hz ?? 10);   // fix 3: unrounded period
    for (const s of this.run.subjects) {
      const raw = new Map((this.scenario?.subjects.find((x) => x.id === s.id)?.frames ?? []).map((f) => [Math.round(f.t * 1000), f]));
      const out: FrameInfo[] = [];
      for (const span of s.spans) {
        for (const f of span.frames) {
          const sf = raw.get(f.tMs);
          if (!sf) continue;
          // fix 3: the engine frame says which part was seen (head, torso, each hand). Nothing is recomputed here.
          out.push({
            tMs: f.tMs, observed: f.observed, head: f.head.seen, torso: f.torso.seen,
            handsSeen: [!!f.handsSeen[0], !!f.handsSeen[1]], floorPos: sf.floorPos, pin: f.pin ? f.pin.pos : null,
          });
        }
      }
      this.frames.set(s.id, out);
    }
  }

  /** Fixed furniture plus every occluder posed at tMs. */
  proxiesAt(tMs: number): PreparedProxy[] {
    let p = this.cache.get(tMs);
    if (!p) {
      const posed = this.scene.occluders.map((s) => occluderProxy(s, this.scenOccs.find((o) => o.id === s.id), tMs));
      p = [...this.fixed, ...prepareProxies(posed)];
      this.cache.set(tMs, p);
    }
    return p;
  }

  posedOccluders(tMs: number): OrientedProxy[] {
    return this.scene.occluders.map((s) => occluderProxy(s, this.scenOccs.find((o) => o.id === s.id), tMs));
  }

  /** Changes when a moving occluder moves by about 1 degree: the shadow only needs a rebuild then. */
  doorSignature(tMs: number): string {
    return this.posedOccluders(tMs).map((o) => `${o.id}:${Math.round(o.rotYDeg)}:${o.pivot.map((v) => v.toFixed(2)).join(',')}`).join('|');
  }

  events(): GapEvent[] { return this.run?.events ?? []; }

  /** Time ranges where the subject was left out because floorPos is outside the shell ("not in the room"). */
  outsideRoom(id: string): { startMs: number; endMs: number }[] {
    return this.run?.subjects.find((s) => s.id === id)?.outsideRoom ?? [];
  }

  isOutsideRoom(id: string, tSec: number): boolean {
    const ms = tSec * 1000;
    return this.outsideRoom(id).some((r) => ms >= r.startMs && ms < r.endMs);
  }

  /** What the engine says about one subject at time t (seconds). A body needs both neighbouring samples observed. */
  subjectState(id: string, tSec: number): SubjectState {
    const fr = this.frames.get(id);
    if (!fr || !fr.length) return { kind: 'absent' };
    const tMs = tSec * 1000;
    let lo = 0, hi = fr.length - 1;
    if (tMs < fr[0].tMs || tMs > fr[hi].tMs + 1e-6) return { kind: 'absent' };
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].tMs <= tMs) lo = m; else hi = m - 1; }
    const cur = fr[lo];
    const next = lo + 1 < fr.length && Math.abs(fr[lo + 1].tMs - cur.tMs - this.dtMs) < 1 ? fr[lo + 1] : null;
    // A frame holds only until the next sample time. A missing or left-out stretch (outsideRoom) is "absent", not the old state.
    if (!next && tMs - cur.tMs >= this.dtMs - 1e-6) return { kind: 'absent' };
    if (!cur.observed) return { kind: 'unseen', pin: cur.pin };
    if (next && !next.observed) return { kind: 'unseen', pin: cur.floorPos };
    const h = (k: 0 | 1) => cur.handsSeen[k] && (next ? next.handsSeen[k] : true);
    return { kind: 'seen', head: cur.head && (next ? next.head : true), torso: cur.torso && (next ? next.torso : true), handsSeen: [h(0), h(1)] };
  }

  /** Coverage at the door pose of tMs (CON-COV, 0.25 m grid). Throws EngineError. */
  coverage(tMs: number): CoverageResult {
    return computeCoverage({ ...this.scene, proxies: [...this.scene.proxies, ...this.posedOccluders(tMs)] });
  }

  /** Walk/clamp the Probe Dummy on the floor against shell + proxies at tMs (CON-HUMAN). */
  stepDummy(pos: Vec3, deltaXZ: [number, number], tMs: number, radius?: number): StepDummyResult {
    const proxies = [...this.scene.proxies, ...this.posedOccluders(tMs)];
    return stepDummyPos({ shell: this.scene.shell, proxies }, pos, deltaXZ, radius);
  }

  /** Evaluate fixed CCTV visibility of the Probe Dummy at tMs (CON-HUMAN / CON-OBS). */
  probeDummy(pos: Vec3, yawDeg: number, tMs: number): ObservedResult {
    const proxies = [...this.scene.proxies, ...this.posedOccluders(tMs)];
    return probeDummyCctv({ shell: this.scene.shell, proxies }, this.cams, { floorPos: pos, yawDeg });
  }

  /** Evaluate person-to-person sightline at tMs (CON-HUMAN). */
  humanSightline(observer: HumanObserver, target: HumanTarget, tMs: number): HumanSightlineResult {
    const proxies = [...this.scene.proxies, ...this.posedOccluders(tMs)];
    return evaluateHumanSightline({ shell: this.scene.shell, proxies }, observer, target);
  }

  /** Tracked open-vocabulary objects at tMs (CON-FORENSICS). */
  trackedObjects(): TrackedObject[] {
    return this.scenario?.trackedObjects ?? [];
  }

  objectsAt(tMs: number): TrackedObjectState[] {
    const objs = this.trackedObjects();
    if (!objs.length) return [];
    const proxies = [...this.scene.proxies, ...this.posedOccluders(tMs)];
    return observeObjectsAt({ shell: this.scene.shell, proxies }, this.cams, objs, tMs);
  }

  /** Subject pose and CCTV-observed flags at tSec (interpolated between observed adjacent samples). */
  subjectPoseAt(id: string, tSec: number): SubjectPose | null {
    const subj = this.scenario?.subjects.find((s) => s.id === id);
    if (!subj || !subj.frames.length) return null;
    const st = this.subjectState(id, tSec);
    if (st.kind === 'absent') return null;

    const frames = subj.frames;
    let i = 1;
    while (i < frames.length - 1 && frames[i].t < tSec) i++;
    const i1 = Math.max(0, i - 1), i2 = Math.min(frames.length - 1, i);
    const f1 = frames[i1], f2 = frames[i2];
    const span = f2.t - f1.t;
    const u = span > 1e-6 ? Math.min(1, Math.max(0, (tSec - f1.t) / span)) : 0;
    const lerp = (a: number, b: number) => a + (b - a) * u;
    const lerpV3 = (a: Vec3, b: Vec3): Vec3 => [lerp(a[0], b[0]), lerp(a[1], b[1]), lerp(a[2], b[2])];
    const wrapDeg = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
    const num = (f: typeof f1, k: string, fb: number) => (typeof f[k] === 'number' ? (f[k] as number) : fb);

    const hy1 = num(f1, 'headYawDeg', num(f1, 'headingDeg', 0));
    const hy2 = num(f2, 'headYawDeg', num(f2, 'headingDeg', 0));
    const hp1 = num(f1, 'headPitchDeg', 0);
    const hp2 = num(f2, 'headPitchDeg', 0);

    const handsWorld = f1.handsWorld.map((h1, idx) => lerpV3(h1, f2.handsWorld[idx] ?? h1));
    return {
      observed: st.kind === 'seen',
      headSeen: st.kind === 'seen' ? st.head : false,
      torsoSeen: st.kind === 'seen' ? st.torso : false,
      handsSeen: st.kind === 'seen' ? [...st.handsSeen] : f1.handsWorld.map(() => false),
      floorPos: lerpV3(f1.floorPos, f2.floorPos),
      headYawDeg: hy1 + wrapDeg(hy2 - hy1) * u,
      headPitchDeg: lerp(hp1, hp2),
      handsWorld,
    };
  }

  private makeSurfaces(): Surface[] {
    const [w, h, d] = this.scene.shell.max;
    const S = (id: string, origin: Vec3, u: Vec3, v: Vec3, normal: Vec3, sampleLift: number, drawLift: number): Surface => ({
      id, origin, u, v, normal, sampleLift, drawLift,
      nu: cells(Math.hypot(...u)), nv: cells(Math.hypot(...v)),
    });
    const out: Surface[] = [
      S('floor', [0, 0, 0], [w, 0, 0], [0, 0, d], [0, 1, 0], 0.05, 0.012),
      S('wall-x0', [0, 0, 0], [0, 0, d], [0, h, 0], [1, 0, 0], 0.02, 0.012),
      S('wall-x1', [w, 0, 0], [0, 0, d], [0, h, 0], [-1, 0, 0], 0.02, 0.012),
      S('wall-z0', [0, 0, 0], [w, 0, 0], [0, h, 0], [0, 0, 1], 0.02, 0.012),
      S('wall-z1', [0, 0, d], [w, 0, 0], [0, h, 0], [0, 0, -1], 0.02, 0.012),
    ];
    for (const f of this.scene.proxies) {
      out.push(S(`top-${f.id}`, [f.min[0], f.max[1], f.min[2]], [f.max[0] - f.min[0], 0, 0], [0, 0, f.max[2] - f.min[2]], [0, 1, 0], 0.01, 0.006));
    }
    return out;
  }

  /** Per-cell RGBA for one surface: transparent where some camera sees it, slate with a crimson edge where none does. */
  shadow(s: Surface, tMs: number): Shadow {
    const pps = this.proxiesAt(tMs);
    const { nu, nv } = s;
    const st = new Uint8Array(nu * nv); // 0 no surface here (inside a solid), 1 seen, 2 not observed
    const p: Vec3 = [0, 0, 0];
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = (i + 0.5) / nu, b = (j + 0.5) / nv;
        for (let k = 0; k < 3; k++) p[k] = s.origin[k] + s.u[k] * a + s.v[k] * b + s.normal[k] * s.sampleLift;
        if (insideAnyProxy(pps, p)) continue;
        st[j * nu + i] = this.cams.some((c) => pointStatePrepared(c, p, this.scene.shell, pps).state === 'SEEN') ? 1 : 2;
      }
    }
    const data = new Uint8Array(nu * nv * 4);
    let unseen = 0, total = 0;
    const at = (i: number, j: number) => (i < 0 || j < 0 || i >= nu || j >= nv ? 0 : st[j * nu + i]);
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const v = st[j * nu + i];
        if (v === 0) continue;
        total++;
        if (v === 1) continue;
        unseen++;
        const edge = at(i - 1, j) === 1 || at(i + 1, j) === 1 || at(i, j - 1) === 1 || at(i, j + 1) === 1;
        const o = (j * nu + i) * 4;
        if (edge) { data[o] = 200; data[o + 1] = 30; data[o + 2] = 30; data[o + 3] = 225; }
        else if ((i + j) % HATCH === 0) { data[o] = 200; data[o + 1] = 30; data[o + 2] = 30; data[o + 3] = 70; }   // hatch: not colour alone
        else { data[o] = 30; data[o + 1] = 36; data[o + 2] = 43; data[o + 3] = 140; }
      }
    }
    return { data, nu, nv, unseen, total };
  }
}
