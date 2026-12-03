import { useEffect, useMemo, useState } from 'react';
import type { CoverageResult, GapEvent } from '@engine';
import { useApp, type Camera } from './store';
import { demoAssumption } from './visibility';
import { toErr, type EngineErr, type EngineModel } from './engineBridge';
import type { actions as Actions } from './Rig';

const fmt = (t: number) => `${t.toFixed(1)} s`;
const sec = (ms: number) => (ms / 1000).toFixed(1);
const demo = demoAssumption();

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
  const subjects = model.scenario?.subjects ?? [];
  if (!subjects.length) return null;
  return (
    <div className="chips" aria-label="Subjects">
      {subjects.map((s) => {
        const st = demo ? ({ kind: 'seen', head: true, torso: true, handsSeen: [true, true] } as const) : model.subjectState(s.id, tq);
        let text: string, bad: boolean, icon = '\u25CF';
        if (st.kind === 'seen') {
          const miss = [!st.head && 'head', !st.torso && 'torso', !st.handsSeen[0] && 'left hand', !st.handsSeen[1] && 'right hand'].filter(Boolean);
          bad = miss.length > 0;
          icon = bad ? '\u25C6' : icon;
          text = bad ? `observed; not seen: ${miss.join(', ')}` : 'observed';
        } else if (st.kind === 'unseen') {
          bad = true; icon = '\u25B2';
          text = st.pin ? 'NOT OBSERVED, pin at last observed position' : 'NOT OBSERVED, position unknown';
        } else {
          bad = false; icon = '\u25CB';
          text = model.isOutsideRoom(s.id, tq) ? 'not in the room (no body, no position)' : 'no data at this time';
        }
        return <div key={s.id} className={bad ? 'chip bad' : 'chip'}><span aria-hidden>{icon}</span> {s.label ?? s.id}: {text}</div>;
      })}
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
      {err && <p className="small errtxt" role="alert">Engine error {err.code}: {err.message}. Showing the last valid result.</p>}
      {cov.err && !err && <p className="small errtxt" role="alert">Coverage error {cov.err.code}: {cov.err.message}</p>}
      {cov.res && (
        <table className={stale ? 'cov stale' : 'cov'}>
          <thead><tr><th /><th>Seen</th><th>Blind</th><th>Blind area</th></tr></thead>
          <tbody>{row('Floor (0.05 m)', cov.res.floor)}{row('Hands (1.05 m)', cov.res.hand)}</tbody>
        </table>
      )}
      <p className="dim small">Grid 0.25 m on the walkable floor, door pose at {fmt(tMs / 1000)}. Mounts are guesses.</p>
      {cams.map((c) => (
        <fieldset key={c.id}>
          <legend>{c.label}</legend>
          <div className="small dim">x {c.position[0].toFixed(2)} m, z {c.position[2].toFixed(2)} m, height {c.position[1].toFixed(2)} m</div>
          <label className="sl">Yaw {c.yawDeg.toFixed(0)}°<input type="range" min={-180} max={180} step={1} value={Math.max(-180, Math.min(180, c.yawDeg))} onChange={(e) => patch(c.id, { yawDeg: Number(e.target.value) })} /></label>
          <label className="sl">Pitch {c.pitchDeg.toFixed(0)}°<input type="range" min={-90} max={0} step={1} value={c.pitchDeg} onChange={(e) => patch(c.id, { pitchDeg: Number(e.target.value) })} /></label>
        </fieldset>
      ))}
      <button className="wide" onClick={() => set({ cams: shell.cameras })}>Reset cameras</button>
    </aside>
  );
}

export function Hud({ actions }: { actions: typeof Actions }) {
  const s = useApp();
  const { shell, view, camIdx, peeled, model, engineError } = s;
  const cams = s.cams;
  const scale = shell!.pointsTransform.scaleUncertainty ?? '±20%';
  const events = model?.events() ?? [];
  const evBars = useMemo(() => events, [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const outBars = model ? outsideAll(model) : [];
  return (
    <>
      <header className="bar" role="toolbar" aria-label="Views">
        <strong className="brand">Vault Sightline Shadow</strong>
        {cams.map((c, i) => (
          <button key={c.id} className={view === 'cctv' && camIdx === i ? 'on' : ''} aria-pressed={view === 'cctv' && camIdx === i}
            onClick={() => actions.goto('cctv', i)}>{c.label.split(' - ')[0]}</button>
        ))}
        <button className={view === 'pov' ? 'on' : ''} aria-pressed={view === 'pov'} onClick={() => actions.goto('pov')}>Person POV</button>
        <button className={view === 'orbit' ? 'on' : ''} aria-pressed={view === 'orbit'} onClick={() => actions.goto('orbit')}>Orbit</button>
        <span className="sp" />
        <button className={s.plannerOpen ? 'on' : ''} onClick={() => s.set({ plannerOpen: !s.plannerOpen })}>Planner</button>
        <label className="chk"><input type="checkbox" checked={s.showProxies} onChange={(e) => s.set({ showProxies: e.target.checked })} /> Furniture boxes</label>
        <label className="chk"><input type="checkbox" checked={s.lowQuality} onChange={(e) => s.set({ lowQuality: e.target.checked })} /> Low quality</label>
      </header>

      <div className="hint" aria-live="polite">
        {peeled ? 'Frozen. Drag to look around. Esc returns.' :
          view === 'cctv' ? 'Right-click to peel into 3D' :
          view === 'pov' ? 'Click, then mouse look. W A S D to walk, Shift to run' : 'Drag to orbit, wheel to zoom'}
        {peeled && <button className="ret" onClick={() => actions.returnToCctv()}>Return to CCTV</button>}
      </div>

      {engineError && <div className="errbar" role="alert">Engine error {engineError.code}: {engineError.message}{model ? '. Showing the last valid result.' : ''}</div>}
      {model && <Alerts model={model} />}
      {model && <Chips model={model} />}

      <aside className="legend" aria-label="Legend and limits">
        <div className="row"><span className="sw" aria-hidden /> <b>Not observed</b> <span className="dim">no camera sees this surface</span></div>
        <div className="row"><span className="pin" aria-hidden /> <b>Pin</b> <span className="dim">a person no camera observed (never a body)</span></div>
        <p className="dim small">Views are renders of a room scan, not camera footage. Scale is a GUESS ({scale}). The ceiling was not scanned. Camera mounts are guessed. Boxes are proxies. Shadows are computed on the boxes, not on the points.</p>
        <p className="dim small">Pose is illustrative, from tracked points. A body is drawn only while the engine says it is observed; hands only while a camera sees them.</p>
        {demo && <p className="small demo">DEMO: engine ignored, all subjects assumed observed.</p>}
        {!s.loaded && <p className="dim small">Loading scan…</p>}
      </aside>

      {model && !s.plannerOpen && <EventList model={model} />}
      {s.plannerOpen && <Planner model={model} err={engineError} />}

      <footer className="timeline">
        <button onClick={() => s.set({ playing: !s.playing })} aria-label={s.playing ? 'Pause' : 'Play'} disabled={peeled}>{s.playing ? 'Pause' : 'Play'}</button>
        <div className="track">
          <input type="range" min={0} max={s.duration} step={0.05} value={s.time} aria-label="Timeline"
            disabled={peeled} onChange={(e) => s.set({ time: Number(e.target.value), playing: false })} />
          <div className="evbars" aria-hidden>
            {outBars.map((o) => (
              <span key={`o${o.id}${o.startMs}`} className="evbar out"
                style={{ left: `${(o.startMs / 1000 / s.duration) * 100}%`, width: `${Math.max(0.6, ((o.endMs - o.startMs) / 1000 / s.duration) * 100)}%` }}
                title={`Not in the room ${sec(o.startMs)} to ${sec(o.endMs)} s`} />
            ))}
            {evBars.map((e) => (
              <span key={`${e.subjectId}${e.type}${e.startMs}`} className={e.type === 'BLIND_SPOT_GAP' ? 'evbar gap' : 'evbar unobs'}
                style={{ left: `${(e.startMs / 1000 / s.duration) * 100}%`, width: `${Math.max(0.6, (e.durationMs / 1000 / s.duration) * 100)}%` }}
                title={`${e.type} ${sec(e.startMs)} to ${sec(e.endMs)} s`} />
            ))}
          </div>
        </div>
        <span className="t">{fmt(s.time)} / {fmt(s.duration)}</span>
      </footer>
    </>
  );
}
