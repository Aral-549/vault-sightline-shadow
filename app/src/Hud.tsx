import { useEffect, useMemo, useState } from 'react';
import type { CoverageResult, GapEvent } from '@engine';
import { SUBJECT_PALETTE } from './DetroitMaterial';
import { useApp, renderMode, type AvatarMode, type Camera, type SceneMeta } from './store';
import { demoAssumption } from './visibility';
import { plainReason, toErr, type EngineErr, type EngineModel, type HumanObserver, type HumanTarget } from './engineBridge';
import type { actions as Actions } from './Rig';

const INGEST_API = 'http://127.0.0.1:4174';

const fmt = (t: number) => `${t.toFixed(1)} s`;
const sec = (ms: number) => (ms / 1000).toFixed(1);
const demo = demoAssumption();

/** B1: an error is never shown as "nothing found". A model counts as valid only when its scenario run worked. */
const useValid = () => useApp((s) => (s.model && !s.model.runError ? s.model : null));

function NotComputed() {
  const err = useApp((s) => s.engineError);
  const cams = useApp((s) => s.cams);
  if (!err) return <p className="small errtxt" role="alert">Events not computed: the scenario was not loaded.</p>;
  return <p className="small errtxt" role="alert">Events not computed: {plainReason(err, cams)} ({err.code}).</p>;
}

function useLabels() {
  const shell = useApp((s) => s.shell)!;
  const cams = useApp((s) => s.cams);
  const model = useApp((s) => s.model);
  const subj = (id?: string) => (model?.scenario?.subjects.find((x) => x.id === id)?.label ?? id ?? 'Subject');
  const cam = (id: string | null) => (id === null ? 'no camera' : cams.find((c) => c.id === id)?.label ?? id);
  const blocker = (id: string) => {
    if (id === 'NO_COVERAGE') return "outside every camera's view";   // wording rule of CON-GAP
    const l = shell.furniture.find((f) => f.id === id)?.label ?? shell.occluders.find((o) => o.id === id)?.label ?? id;
    return `hidden by ${l}`;
  };
  return { subj, cam, blocker };
}

function eventText(e: GapEvent, L: ReturnType<typeof useLabels>) {
  const what = e.type === 'BLIND_SPOT_GAP' ? 'Hands not observed' : 'Subject not observed';
  const seen = e.lastObservedCam === null || e.lastObservedMs === null ? 'never observed before this' : `last observed by ${L.cam(e.lastObservedCam)} at ${sec(e.lastObservedMs)} s`;
  return {
    title: `${L.subj(e.subjectId)}: ${what}`,
    detail: `${sec(e.startMs)} to ${sec(e.endMs)} s (${sec(e.durationMs)} s), ${L.blocker(e.occluderId)}, ${seen}${e.openEnded ? ', still open at the end of the data' : ''}`,
  };
}

function Alerts({ model }: { model: EngineModel }) {
  const L = useLabels();
  const tq = useApp((s) => Math.floor(s.time * 10) / 10);
  const live = model.events().filter((e) => tq * 1000 >= e.startMs + 400 && tq * 1000 < e.endMs);
  if (!live.length) return null;
  return (
    <div className="alerts" role="alert" aria-live="assertive">
      {live.map((e) => {
        const t = eventText(e, L);
        return <div key={`${e.subjectId}${e.type}${e.startMs}`} className="alert"><span className="ico" aria-hidden>{e.type === 'BLIND_SPOT_GAP' ? '◆' : '▲'}</span> <b>{t.title}</b> since {sec(e.startMs)} s <span className="dim">{t.detail.split(', ').slice(2).join(', ')}</span></div>;
      })}
    </div>
  );
}

function Chips({ model }: { model: EngineModel }) {
  const tq = useApp((s) => Math.floor(s.time * 10) / 10);
  const view = useApp((s) => s.view);
  const scanAnalysis = useApp((s) => s.scanAnalysis);
  const subjects = model.scenario?.subjects ?? [];
  const objs = useMemo(() => {
    try { return model.objectsAt(Math.round(tq * 1000)); } catch { return []; }
  }, [model, tq]);
  if (!subjects.length && !objs.length) return null;
  const compact = view === 'free' || scanAnalysis;
  const activeSubjects = subjects.filter((s) => {
    if (!compact) return true;
    const st = demo ? ({ kind: 'seen' } as const) : model.subjectState(s.id, tq);
    return st.kind !== 'absent';
  });
  const obsCount = objs.filter((o) => o.observed).length;
  const obsNames = objs.filter((o) => o.observed).map((o) => o.label);
  const objSummary = obsNames.length
    ? `${obsCount}/${objs.length} seen (${obsNames.slice(0, 3).join(', ')}${obsNames.length > 3 ? ', ...' : ''})`
    : `0/${objs.length} seen`;

  return (
    <div className="chips" aria-label="Subjects">
      {activeSubjects.map((s, idx) => {
        const st = demo ? ({ kind: 'seen', head: true, torso: true, handsSeen: [true, true] } as const) : model.subjectState(s.id, tq);
        const pal = SUBJECT_PALETTE[idx % SUBJECT_PALETTE.length];
        let text: string, bad: boolean, icon = '\u25CF';
        if (st.kind === 'seen') {
          const miss = [!st.head && 'head', !st.torso && 'torso', !st.handsSeen[0] && 'left hand', !st.handsSeen[1] && 'right hand'].filter(Boolean);
          bad = miss.length > 0;
          icon = bad ? '\u25C6' : icon;
          text = bad ? `observed; missing: ${miss.join(', ')}` : 'observed';
        } else if (st.kind === 'unseen') {
          bad = true; icon = '\u25B2';
          text = st.pin ? 'NOT OBSERVED (pin)' : 'NOT OBSERVED';
        } else {
          bad = false; icon = '\u25CB';
          text = model.isOutsideRoom(s.id, tq) ? 'not in room' : 'no data';
        }
        return (
          <div key={s.id} className={bad ? 'chip bad' : 'chip'}>
            <span aria-hidden style={{ color: pal.outline }}>{icon}</span> {s.label ?? s.id}: {text}
          </div>
        );
      })}
      {objs.length > 0 && (
        <div className={obsCount > 0 ? 'chip obj' : 'chip bad'}>
          <span aria-hidden style={{ color: '#ef4444' }}>■</span> Objects: {objSummary}
        </div>
      )}
    </div>
  );
}

const outsideAll = (model: EngineModel) =>
  (model.scenario?.subjects ?? []).flatMap((s) => model.outsideRoom(s.id).map((r) => ({ id: s.id, ...r })));

function EventList({ model }: { model: EngineModel }) {
  const L = useLabels();
  const set = useApp((s) => s.set);
  const ev = model.events();
  const out = outsideAll(model);
  return (
    <aside className="events" aria-label="Events">
      <h3>Live guard events</h3>
      {!ev.length && <p className="dim small">No gap of 0.4 s or more.</p>}
      {out.length > 0 && (
        <ul>
          {out.map((o) => (
            <li key={`${o.id}${o.startMs}`}>
              <button className="evbtn" onClick={() => set({ time: o.startMs / 1000, playing: false })}>
                <span className="tag out">{'\u25CB'} NOT IN THE ROOM</span>
                <b>{L.subj(o.id)}: not in the room</b>
                <span className="dim small">{sec(o.startMs)} to {sec(o.endMs)} s. No body drawn: the engine has no position inside the room.</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul>
        {ev.map((e) => {
          const t = eventText(e, L);
          return (
            <li key={`${e.subjectId}${e.type}${e.startMs}`}>
              <button className="evbtn" onClick={() => set({ time: e.startMs / 1000, playing: false })}>
                <span className={e.type === 'BLIND_SPOT_GAP' ? 'tag gap' : 'tag unobs'}>{e.type === 'BLIND_SPOT_GAP' ? '◆ HANDS' : '▲ SUBJECT'}</span>
                <b>{t.title}</b>
                <span className="dim small">{t.detail}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function Planner({ model, err }: { model: EngineModel | null; err: EngineErr | null }) {
  const valid = useValid();
  const cams = useApp((s) => s.cams);
  const shell = useApp((s) => s.shell)!;
  const set = useApp((s) => s.set);
  const tMs = Math.round(useApp((s) => s.time) * 1000);
  const sig = model ? model.doorSignature(tMs) : '';
  const [cov, setCov] = useState<{ res?: CoverageResult; err?: EngineErr }>({});
  useEffect(() => {
    if (!model) return;
    try { setCov({ res: model.coverage(tMs) }); } catch (e) { setCov((c) => ({ res: c.res, err: toErr(e) })); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, sig]);
  const patch = (id: string, p: Partial<Camera>) => set({ cams: cams.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  const row = (name: string, h?: CoverageResult['floor']) => h && (
    <tr><td>{name}</td><td>{h.visiblePct.toFixed(1)} %</td><td>{h.mutualBlindPct.toFixed(1)} %</td><td>{h.mutualBlindAreaM2.toFixed(2)} m²</td></tr>
  );
  const stale = !!err;
  return (
    <aside className="planner" aria-label="Camera planner">
      <h3>Camera planner (Mode 5)</h3>
      <p className="dim small">Drag a white camera ball in Orbit view, or use the sliders. Coverage and shadow come from the engine.</p>
      {err && <p className="small errtxt" role="alert">{plainReason(err, cams)[0].toUpperCase() + plainReason(err, cams).slice(1)} ({err.code}).{valid ? ' Showing the last valid result.' : ' No valid result yet.'}</p>}
      {cov.err && !err && <p className="small errtxt" role="alert">{plainReason(cov.err, cams)[0].toUpperCase() + plainReason(cov.err, cams).slice(1)} ({cov.err.code}).</p>}
      {cov.res && (
        <table className={stale ? 'cov stale' : 'cov'}>
          <thead><tr><th /><th>Seen</th><th>Blind</th><th>Blind area</th></tr></thead>
          <tbody>{row('Floor (0.05 m)', cov.res.floor)}{row('Hands (1.05 m)', cov.res.hand)}</tbody>
        </table>
      )}
      <p className="dim small">Grid 0.25 m on the walkable floor, door pose at {fmt(tMs / 1000)} (no effect on this grid today). Mounts are guesses.</p>
      {cams.map((c) => (
        <fieldset key={c.id}>
          <legend>{c.label}</legend>
          <div className="small dim">x {c.position[0].toFixed(2)} m, z {c.position[2].toFixed(2)} m, height {c.position[1].toFixed(2)} m</div>
          <label className="sl">Yaw {c.yawDeg.toFixed(0)}°<input type="range" min={-180} max={180} step={1} value={Math.max(-180, Math.min(180, c.yawDeg))} onChange={(e) => patch(c.id, { yawDeg: Number(e.target.value) })} /></label>
          <label className="sl">Pitch {c.pitchDeg.toFixed(0)}°<input type="range" min={-90} max={0} step={1} value={c.pitchDeg} onChange={(e) => patch(c.id, { pitchDeg: Number(e.target.value) })} /></label>
        </fieldset>
      ))}
      <div className="prow">
        {!cams.some((c) => c.id === 'cam_virtual') ? (
          <button className="wide accent" onClick={() => {
            const [w, , d] = shell.shell.size;
            const h = Math.min(2.6, shell.shell.surfaces.ceiling.y - 0.1);
            const vc: Camera = {
              id: 'cam_virtual',
              label: 'CAM 03 - virtual',
              position: [Number((w * 0.15).toFixed(2)), Number(h.toFixed(2)), Number((d * 0.88).toFixed(2))],
              yawDeg: -140,
              pitchDeg: -45,
              rollDeg: 0,
              fovDeg: 68,
            };
            set({ cams: [...cams, vc] });
          }}>+ Add virtual CAM 03</button>
        ) : (
          <button className="wide" onClick={() => set({ cams: cams.filter((c) => c.id !== 'cam_virtual') })}>Remove virtual CAM 03</button>
        )}
        <button className="wide" onClick={() => set({ cams: shell.cameras })}>Reset cameras</button>
      </div>
    </aside>
  );
}

function CctvBurnIn() {
  const view = useApp((s) => s.view);
  const peeled = useApp((s) => s.peeled);
  const camIdx = useApp((s) => s.camIdx);
  const validCams = useApp((s) => s.validCams);
  const cams = useApp((s) => s.cams);
  const time = useApp((s) => s.time);
  if (view !== 'cctv' || peeled) return null;
  const active = (validCams.length ? validCams : cams)[camIdx] ?? cams[0];
  if (!active) return null;
  const mode = renderMode();
  return (
    <div className="burnin" aria-hidden>
      <div className="burn-row"><span className="dot" /> <b>{active.label}</b></div>
      <div className="burn-sub">T+{fmt(time)} · {mode === 'pbr' ? 'SYNTHETIC SKIN VIEW' : 'REAL SCAN VIEW'}</div>
      {mode === 'pbr' && <div className="burn-sub skin-tag">Stylised skin, not the real room</div>}
    </div>
  );
}

/** Orbit, POV and peel have no burn-in, so the scan/skin note needs its own badge there. */
function SkinBadge() {
  const view = useApp((s) => s.view);
  const peeled = useApp((s) => s.peeled);
  const hasGlb = useApp((s) => !!s.shell?.generator?.sceneGlb);
  const mode = renderMode();
  if ((view === 'cctv' && !peeled) || mode === 'boxes') return null;
  return (
    <div className="burnin skin-badge" role="note">
      {mode === 'pbr' ? 'SYNTHETIC SKIN VIEW · Stylised skin, not the real room' : hasGlb ? 'REAL 3D SCAN · Textured LiDAR mesh' : 'REAL SCAN VIEW · Points from video'}
    </div>
  );
}

function Timeline({ valid }: { valid: EngineModel | null }) {
  const time = useApp((s) => s.time);
  const duration = useApp((s) => s.duration);
  const playing = useApp((s) => s.playing);
  const peeled = useApp((s) => s.peeled);
  const set = useApp((s) => s.set);
  const evBars = useMemo(() => valid?.events() ?? [], [valid]);
  const outBars = useMemo(() => (valid ? outsideAll(valid) : []), [valid]);
  const pct = duration > 0 ? Math.min(100, Math.max(0, (time / duration) * 100)) : 0;
  return (
    <footer className="timeline">
      <button onClick={() => set({ playing: !playing })} aria-label={playing ? 'Pause' : 'Play'} disabled={peeled}>{playing ? 'Pause' : 'Play'}</button>
      <div className="track">
        <input type="range" min={0} max={duration} step={0.05} value={time} aria-label="Timeline"
          onChange={(e) => set({ time: Number(e.target.value), playing: false })} />
        <div className="segbar" aria-hidden>
          <div className="segfill" style={{ width: `${pct}%` }} />
        </div>
        <div className="evbars" aria-hidden>
          {outBars.map((o) => (
            <span key={`o${o.id}${o.startMs}`} className="evbar out"
              style={{ left: `${(o.startMs / 1000 / duration) * 100}%`, width: `${Math.max(0.6, ((o.endMs - o.startMs) / 1000 / duration) * 100)}%` }}
              title={`Not in the room ${sec(o.startMs)} to ${sec(o.endMs)} s`} />
          ))}
          {evBars.map((e) => (
            <span key={`${e.subjectId}${e.type}${e.startMs}`} className={e.type === 'BLIND_SPOT_GAP' ? 'evbar gap' : 'evbar unobs'}
              style={{ left: `${(e.startMs / 1000 / duration) * 100}%`, width: `${Math.max(0.6, (e.durationMs / 1000 / duration) * 100)}%` }}
              title={`${e.type} ${sec(e.startMs)} to ${sec(e.endMs)} s`} />
          ))}
        </div>
      </div>
      <span className="t">{fmt(time)} / {fmt(duration)}</span>
    </footer>
  );
}

function DetroitVisor({ valid }: { valid: EngineModel | null }) {
  const view = useApp((s) => s.view);
  const scanAnalysis = useApp((s) => s.scanAnalysis);
  const eventsOpen = useApp((s) => s.eventsOpen);
  const set = useApp((s) => s.set);
  const time = useApp((s) => Math.floor(s.time * 10) / 10);
  if (view !== 'free' && !scanAnalysis) return null;

  const evs = valid?.events() ?? [];
  const tMs = Math.round(time * 1000);
  const analyzed = evs.filter((e) => tMs >= e.startMs).length;
  const incomplete = evs.some((e) => tMs >= e.startMs && tMs < e.endMs);

  return (
    <>
      <div className="detroit-visor" aria-hidden>
        <div className="dv-grid" />
        <span className="dv-corner tl" />
        <span className="dv-corner tr" />
        <span className="dv-corner bl" />
        <span className="dv-corner br" />
        {view === 'free' && <div className="dv-reticle"><span /></div>}
      </div>
      <div className={`detroit-status ${incomplete ? 'inc' : 'ok'}`} aria-live="polite">
        <span className="ds-tag">{incomplete ? 'RECONSTRUCT INCOMPLETE' : 'RECONSTRUCT ACTIVE'}</span>
        <span className="ds-sub">{view === 'free' ? 'FREE CAM · WASD FLY' : scanAnalysis ? 'BLUE SCAN OVERLAY' : '3D SCAN'} · T+{fmt(time)}</span>
      </div>
      {valid && (
        <button
          className={eventsOpen ? 'detroit-counter on' : 'detroit-counter'}
          aria-pressed={eventsOpen}
          onClick={() => set({ eventsOpen: !eventsOpen })}
        >
          <span className="dc-lbl">EVENTS ANALYZED</span>
          <strong className="dc-num">{analyzed}/{evs.length}</strong>
        </button>
      )}
    </>
  );
}

function HumanSightlineHud({ model }: { model: EngineModel }) {
  const view = useApp((s) => s.view);
  const povActor = useApp((s) => s.povActor);
  const dummyEnabled = useApp((s) => s.dummyEnabled);
  const dummyPos = useApp((s) => s.dummyPos);
  const dummyYawDeg = useApp((s) => s.dummyYawDeg);
  const dummyPitchDeg = useApp((s) => s.dummyPitchDeg);
  const dummyBlocker = useApp((s) => s.dummyBlocker);
  const time = useApp((s) => Math.floor(s.time * 20) / 20);
  const L = useLabels();
  const tMs = Math.round(time * 1000);

  const dummyCctv = useMemo(() => {
    if (!dummyEnabled) return null;
    try { return model.probeDummy(dummyPos, dummyYawDeg, tMs); } catch { return null; }
  }, [model, dummyEnabled, dummyPos, dummyYawDeg, tMs]);

  const sightlines = useMemo(() => {
    let obs: HumanObserver | null = null;
    if (povActor === 'dummy') {
      if (!dummyEnabled) return { obsStatus: 'DUMMY_DISABLED' as const, items: [] };
      obs = { kind: 'dummy', floorPos: dummyPos, yawDeg: dummyYawDeg, pitchDeg: dummyPitchDeg };
    } else {
      const sp = model.subjectPoseAt(povActor, time);
      if (!sp) return { obsStatus: 'OBSERVER_NOT_OBSERVED' as const, items: [] };
      obs = {
        kind: 'subject', id: povActor, observed: sp.observed, headSeen: sp.headSeen,
        floorPos: sp.floorPos, yawDeg: sp.headYawDeg, pitchDeg: sp.headPitchDeg,
      };
    }

    const targets: { label: string; tgt: HumanTarget }[] = [];
    if (povActor !== 'dummy' && dummyEnabled) {
      targets.push({ label: 'Probe Dummy', tgt: { kind: 'dummy', floorPos: dummyPos } });
    }
    for (const sub of model.scenario?.subjects ?? []) {
      if (sub.id === povActor) continue;
      const tp = model.subjectPoseAt(sub.id, time);
      targets.push({
        label: L.subj(sub.id),
        tgt: tp
          ? {
              kind: 'subject', id: sub.id, observed: tp.observed, headSeen: tp.headSeen,
              torsoSeen: tp.torsoSeen, handsSeen: tp.handsSeen, floorPos: tp.floorPos, handsWorld: tp.handsWorld,
            }
          : {
              kind: 'subject', id: sub.id, observed: false, headSeen: false,
              torsoSeen: false, handsSeen: [false], floorPos: [0, 0, 0], handsWorld: [[0, 0.9, 0]],
            },
      });
    }

    const items: { label: string; summary: string; ok: boolean }[] = [];
    let obsStatus: 'OK' | 'OBSERVER_NOT_OBSERVED' = 'OK';
    for (const item of targets) {
      try {
        const res = model.humanSightline(obs, item.tgt, tMs);
        if (res.status === 'OBSERVER_NOT_OBSERVED') {
          obsStatus = 'OBSERVER_NOT_OBSERVED';
          break;
        }
        if (res.status === 'TARGET_NOT_OBSERVED' || !res.parts) {
          items.push({ label: item.label, summary: 'not observed by CCTV (sightline unverified)', ok: false });
          continue;
        }
        const seen: string[] = [];
        if (res.parts.head.state === 'SEEN') seen.push('head');
        if (res.parts.torso.state === 'SEEN') seen.push('torso');
        if (res.parts.hands.some((h) => h.state === 'SEEN')) seen.push('hands');
        const blocker = [res.parts.head, res.parts.torso, ...res.parts.hands].find((p) => p.state === 'BLOCKED')?.blockerId;
        const summary = seen.length
          ? `sees ${seen.join(', ')}${blocker ? ` (partial block: ${blocker})` : ''}`
          : blocker ? `blocked by ${blocker}` : 'out of human view';
        items.push({ label: item.label, summary, ok: seen.length > 0 });
      } catch {
        items.push({ label: item.label, summary: 'observer outside room or inside box', ok: false });
      }
    }
    return { obsStatus, items };
  }, [model, povActor, dummyEnabled, dummyPos, dummyYawDeg, dummyPitchDeg, time, tMs, L]);

  const actorName = povActor === 'dummy' ? 'Probe Dummy' : L.subj(povActor);
  const dummyCams = dummyCctv?.subjectPerCamera.filter((c) => c.state === 'SEEN').map((c) => L.cam(c.camId)) ?? [];
  const dummyBlock = dummyCctv?.subjectPerCamera.find((c) => c.state === 'BLOCKED' || c.state === 'INSIDE')?.blockerId;

  return (
    <>
      {view === 'pov' && povActor !== 'dummy' && povActor !== '' && sightlines.obsStatus === 'OBSERVER_NOT_OBSERVED' && (
        <div className="pov-unobs" role="status">
          <strong>{actorName}: POV unavailable</strong>
          <span className="small dim">Head not observed by any CCTV camera at {fmt(time)} — sightline is never guessed.</span>
        </div>
      )}
      {(view === 'pov' || dummyEnabled) && (
        <aside className="humanbox" aria-label="Person sightline status">
          {dummyEnabled && dummyCctv && (
            <div className={dummyCctv.observed ? 'row ok' : 'row bad'}>
              <b>Probe Dummy:</b>{' '}
              {dummyCctv.observed
                ? `Observed (${dummyCams.join(', ')})`
                : `NOT OBSERVED (${dummyBlock ? `blocked by ${dummyBlock}` : 'outside camera view'})`}
              {dummyBlocker && <span className="dim"> · wall/box stop: {dummyBlocker}</span>}
            </div>
          )}
          <div className="row dim small">
            <b>{actorName} POV:</b>{' '}
            {sightlines.obsStatus === 'OBSERVER_NOT_OBSERVED'
              ? 'Head not observed by CCTV (unverified)'
              : sightlines.obsStatus === 'DUMMY_DISABLED'
                ? 'Select a tracked subject for Person POV'
                : sightlines.items.length === 0
                  ? 'No other person in scene'
                  : sightlines.items.map((it) => `${it.label}: ${it.summary}`).join(' | ')}
          </div>
        </aside>
      )}
    </>
  );
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const sceneId = useApp((s) => s.sceneId);
  const cams = useApp((s) => s.cams);
  const set = useApp((s) => s.set);
  const [mode, setMode] = useState<'lidar' | 'room' | 'cctv'>('lidar');
  const [name, setName] = useState('my_scan');
  const [inputPath, setInputPath] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [camId, setCamId] = useState(cams[0]?.id ?? 'cam1');
  const [frames, setFrames] = useState(30);
  const [scale, setScale] = useState(1.0);
  const [status, setStatus] = useState<string>('');
  const [stages, setStages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!file && !inputPath.trim()) { setStatus('Pick a file or enter a local file path.'); return; }
    setBusy(true); setStatus('Submitting to local ingest server...'); setStages([]);
    try {
      const endpoint = mode === 'lidar'
        ? `${INGEST_API}/ingest-lidar`
        : mode === 'room' ? `${INGEST_API}/ingest-room` : `${INGEST_API}/ingest-cctv`;
      let resp: Response;
      if (file) {
        const fd = new FormData();
        fd.append('file', file);
        if (mode === 'lidar') { fd.append('name', name); fd.append('scale', String(scale)); }
        else if (mode === 'room') { fd.append('name', name); fd.append('frames', String(frames)); }
        else { fd.append('scene', sceneId); fd.append('camId', camId); }
        resp = await fetch(endpoint, { method: 'POST', body: fd });
      } else {
        const p = inputPath.trim();
        const payload = mode === 'lidar'
          ? { scanPath: p, name, scale }
          : mode === 'room'
            ? { videoPath: p, name, frames }
            : { videoPath: p, scene: sceneId, camId };
        resp = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      }
      const start = await resp.json();
      if (!resp.ok) throw new Error(start.error || `HTTP ${resp.status}`);
      setStatus(`Running job ${start.jobId}...`);

      const poll = async (): Promise<void> => {
        const jr = await fetch(`${INGEST_API}/jobs/${start.jobId}`);
        const jd = await jr.json();
        if (Array.isArray(jd.stages)) {
          setStages(jd.stages.map((s: Record<string, unknown>) => `${s.stage}: ${JSON.stringify(s)}`));
        }
        if (jd.status === 'running') {
          setTimeout(() => void poll(), 1200);
          return;
        }
        setBusy(false);
        if (jd.status === 'error') { setStatus(`Failed: ${jd.error}`); return; }
        const sr = await fetch('./scenes/index.json').then((r) => (r.ok ? r.json() : [])).catch(() => []);
        if (Array.isArray(sr)) set({ scenes: sr as SceneMeta[] });
        const targetScene = jd.name || (mode === 'cctv' ? sceneId : name);
        const u = new URL(location.href);
        u.searchParams.set('scene', targetScene);
        history.replaceState(null, '', u);
        set({ sceneId: targetScene, importOpen: false });
      };
      void poll();
    } catch (e) {
      setBusy(false);
      setStatus(`Server offline or error (${String(e)}). Start it with: gpu-env310/bin/python scripts/ingest_server.py`);
    }
  };

  return (
    <div className="modal-bg" role="dialog" aria-label="Import 3D scan or video">
      <div className="modal">
        <div className="modal-hd">
          <strong>Import 3D Scan / CCTV (Real Input -&gt; Output)</strong>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="modal-tabs">
          <button className={mode === 'lidar' ? 'on' : ''} onClick={() => setMode('lidar')}>1. 3D LiDAR (.glb/.obj)</button>
          <button className={mode === 'cctv' ? 'on' : ''} onClick={() => setMode('cctv')} disabled={sceneId === 'default'}>2. Static CCTV -&gt; 3D People</button>
          <button className={mode === 'room' ? 'on' : ''} onClick={() => setMode('room')}>3. Room Video (fallback)</button>
        </div>
        <label className="fld">
          {mode === 'lidar' ? '3D scan file (.glb, .gltf, .obj, .ply)' : 'Video file'}
          <input type="file" accept={mode === 'lidar' ? '.glb,.gltf,.obj,.ply' : 'video/*'} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="fld">Or local path <input type="text" placeholder={mode === 'lidar' ? '/home/.../room.glb' : '/home/.../video.mp4'} value={inputPath} onChange={(e) => setInputPath(e.target.value)} /></label>
        {mode === 'lidar' && (
          <>
            <label className="fld">Scene name <input type="text" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="fld">Metric scale multiplier <input type="number" min={0.01} max={100} step={0.05} value={scale} onChange={(e) => setScale(Number(e.target.value))} /></label>
          </>
        )}
        {mode === 'room' && (
          <>
            <label className="fld">Scene name <input type="text" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="fld">Sample frames <input type="number" min={6} max={50} value={frames} onChange={(e) => setFrames(Number(e.target.value))} /></label>
          </>
        )}
        {mode === 'cctv' && (
          <label className="fld">Target camera
            <select value={camId} onChange={(e) => setCamId(e.target.value)}>
              {cams.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        )}
        <button className="wide accent" disabled={busy} onClick={() => void run()}>{busy ? 'Processing...' : mode === 'lidar' ? 'Ingest 3D Scan' : 'Run Reconstruction'}</button>
        {status && <p className="small dim">{status}</p>}
        {stages.length > 0 && <pre className="stage-log">{stages.join('\n')}</pre>}
      </div>
    </div>
  );
}

export function Hud({ actions }: { actions: typeof Actions }) {
  const shell = useApp((s) => s.shell)!;
  const view = useApp((s) => s.view);
  const camIdx = useApp((s) => s.camIdx);
  const peeled = useApp((s) => s.peeled);
  const scanAnalysis = useApp((s) => s.scanAnalysis);
  const model = useApp((s) => s.model);
  const engineError = useApp((s) => s.engineError);
  const cams = useApp((s) => s.cams);
  const plannerOpen = useApp((s) => s.plannerOpen);
  const showProxies = useApp((s) => s.showProxies);
  const showStaticObjects = useApp((s) => s.showStaticObjects);
  const avatarMode = useApp((s) => s.avatarMode);
  const showCones = useApp((s) => s.showCones);
  const lowQuality = useApp((s) => s.lowQuality);
  const loaded = useApp((s) => s.loaded);
  const duration = useApp((s) => s.duration);
  const dummyEnabled = useApp((s) => s.dummyEnabled);
  const povActor = useApp((s) => s.povActor);
  const sceneId = useApp((s) => s.sceneId);
  const scenes = useApp((s) => s.scenes);
  const importOpen = useApp((s) => s.importOpen);
  const infoOpen = useApp((s) => s.infoOpen);
  const eventsOpen = useApp((s) => s.eventsOpen);
  const scenarioExpected = useApp((s) => !!s.scenarioRaw);
  const detroitHud = view === 'free' || scanAnalysis;
  const showEventsPanel = !plannerOpen && (!detroitHud || eventsOpen);
  const set = useApp((s) => s.set);
  const subjects = model?.scenario?.subjects ?? [];
  const switchScene = (id: string) => {
    const u = new URL(location.href);
    if (id === 'default') u.searchParams.delete('scene'); else u.searchParams.set('scene', id);
    history.replaceState(null, '', u);
    set({ sceneId: id });
  };

  const pt = shell.pointsTransform;
  const basis = pt.scaleRef?.basis;
  const unc = pt.scaleUncertainty ?? 'uncertainty unknown';
  const scaleNote = basis === 'GUESS' ? `Scale is a GUESS (${unc}).` : basis ? `Scale basis: ${basis} (${unc}).` : 'Scale basis unknown.';
  const valid = useValid();

  return (
    <>
      <header className="bar" role="toolbar" aria-label="Views">
        <strong className="brand">Vault Sightline</strong>
        <select className="povsel" aria-label="Scene" value={sceneId} onChange={(e) => switchScene(e.target.value)}>
          <option value="default">Default Scan</option>
          {scenes.map((sc) => <option key={sc.id} value={sc.id}>{sc.label}</option>)}
        </select>
        <button onClick={() => set({ importOpen: true })}>+ Import</button>
        {cams.map((c, i) => (
          <button key={c.id} className={view === 'cctv' && camIdx === i ? 'on' : ''} aria-pressed={view === 'cctv' && camIdx === i}
            onClick={() => actions.goto('cctv', i)}>{c.label.split(' - ')[0]}</button>
        ))}
        <button className={view === 'free' ? 'on' : ''} aria-pressed={view === 'free'} onClick={() => actions.goto('free')}>Free</button>
        <button className={view === 'pov' ? 'on' : ''} aria-pressed={view === 'pov'} disabled={!subjects.length && !dummyEnabled} onClick={() => actions.goto('pov')}>POV</button>
        {(subjects.length > 0 || dummyEnabled) && (
          <select
            className="povsel"
            aria-label="POV actor"
            value={povActor || (subjects[0]?.id ?? 'dummy')}
            onChange={(e) => set({ povActor: e.target.value })}
          >
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.label ?? s.id}</option>)}
            {dummyEnabled && <option value="dummy">Probe Dummy</option>}
          </select>
        )}
        <button className={view === 'orbit' ? 'on' : ''} aria-pressed={view === 'orbit'} onClick={() => actions.goto('orbit')}>Orbit</button>
        <span className="sp" />
        <button className={scanAnalysis ? 'on scanbtn' : ''} aria-pressed={scanAnalysis} onClick={() => set({ scanAnalysis: !scanAnalysis })}>Blue Scan</button>
        <select
          className="povsel"
          aria-label="Avatar look"
          value={avatarMode}
          onChange={(e) => set({ avatarMode: e.target.value as AvatarMode })}
        >
          <option value="hybrid">3D + Line</option>
          <option value="footage">3D Footage</option>
          <option value="outline">Line Dummy</option>
        </select>
        <button className={plannerOpen ? 'on' : ''} onClick={() => set({ plannerOpen: !plannerOpen })}>Planner</button>
        <label className="chk"><input type="checkbox" checked={showProxies} onChange={(e) => set({ showProxies: e.target.checked })} /> Boxes</label>
        <label className="chk"><input type="checkbox" checked={showStaticObjects} onChange={(e) => set({ showStaticObjects: e.target.checked })} /> Static Obj</label>
        {renderMode() !== 'boxes' && !lowQuality && <label className="chk"><input type="checkbox" checked={showCones} onChange={(e) => set({ showCones: e.target.checked })} /> Cones</label>}
        <label className="chk"><input type="checkbox" checked={lowQuality} onChange={(e) => set({ lowQuality: e.target.checked })} /> Low Q</label>
        <button className={infoOpen ? 'on' : ''} aria-pressed={infoOpen} onClick={() => set({ infoOpen: !infoOpen })}>? Info</button>
      </header>

      <CctvBurnIn />
      <SkinBadge />
      <DetroitVisor valid={valid} />

      <div className="hint" aria-live="polite">
        {peeled ? 'Blue scan frozen. Drag to orbit, scrub timeline, right-click toggles scan, Esc returns.' :
          view === 'cctv' ? 'Right-click to peel into blue 3D scan' :
          view === 'free' ? 'Click or drag to look · WASD fly · Space/C up/down · Right-click blue scan' :
          view === 'pov'
            ? 'Subject POV: follows CCTV-observed head pose · Right-click blue scan'
            : 'Drag to orbit · Wheel to zoom · Right-click toggle blue scan'}
        {peeled && <button className="ret" onClick={() => actions.returnToCctv()}>Return to CCTV</button>}
      </div>

      {engineError && <div className="errbar" role="alert">{plainReason(engineError, cams)[0].toUpperCase() + plainReason(engineError, cams).slice(1)} ({engineError.code}).{valid ? ' Showing the last valid result.' : ''}</div>}
      {valid && <Alerts model={valid} />}
      {valid && <Chips model={valid} />}
      {model && !model.runError && <HumanSightlineHud model={model} />}

      {infoOpen ? (
        <aside className="legend" aria-label="Legend and limits">
          <div className="row"><span className="sw" aria-hidden /> <b>Not observed</b> <span className="dim">no camera sees this surface</span></div>
          <div className="row"><span className="pin" aria-hidden /> <b>Pin</b> <span className="dim">a person no camera observed (never a body)</span></div>
          <details className="limits" open>
            <summary>Limits &amp; honesty notes</summary>
            <p className="dim small">Views are renders of a 3D scan, not live camera footage. {scaleNote} Boxes are geometry proxies; sightlines and shadows are computed on those proxies and never guess unseen motion.</p>
            <p className="dim small">Pose follows tracked points. A body is drawn only while observed; head, torso and each hand only while a camera sees them.</p>
            <p className="dim small">This 3D view is a demonstrative spatial aid, not legal evidence. Each event keeps its camera name and timestamp.</p>
          </details>
          {demo && <p className="small demo">DEMO: engine ignored, all subjects assumed observed.</p>}
          {!loaded && <p className="dim small">Loading scan...</p>}
        </aside>
      ) : (demo || !loaded) && (
        <aside className="legend" aria-label="Status">
          {demo && <p className="small demo">DEMO: engine ignored, all subjects assumed observed.</p>}
          {!loaded && <p className="dim small">Loading 3D scan...</p>}
        </aside>
      )}

      {valid && showEventsPanel && <EventList model={valid} />}
      {!valid && showEventsPanel && scenarioExpected && <aside className="events" aria-label="Events"><h3>Live guard events</h3><NotComputed /></aside>}
      {plannerOpen && <Planner model={model} err={engineError} />}
      {importOpen && <ImportModal onClose={() => set({ importOpen: false })} />}

      <Timeline valid={valid} />
    </>
  );
}
