import { Suspense, useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import { EffectComposer, SSAO, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import { useApp, type RoomShell as Shell } from './store';
import { CameraMarkers, MovableOccluders, PointCloud, Proxies, RoomShell } from './Room';
import { Rig, actions } from './Rig';
import { SubjectLayer } from './SubjectLayer';
import { Shadows } from './Shadows';
import { Hud } from './Hud';
import { EngineModel, toErr } from './engineBridge';

function Scene() {
  const low = useApp((s) => s.lowQuality);
  return (
    <>
      <color attach="background" args={['#10151b']} />
      <fog attach="fog" args={['#10151b', 9, 20]} />
      <hemisphereLight args={['#dfe7f0', '#2a323c', 0.9]} />
      <directionalLight position={[3, 5, 2]} intensity={0.8} />
      <PointCloud />
      <RoomShell />
      <Proxies />
      <MovableOccluders />
      <Shadows />
      <CameraMarkers />
      <SubjectLayer />
      <Rig />
      {!low && (
        <EffectComposer multisampling={0}>
          <SSAO samples={16} radius={0.12} intensity={14} luminanceInfluence={0.6} bias={0.03} worldDistanceThreshold={8} worldDistanceFalloff={4} worldProximityThreshold={0.5} worldProximityFalloff={0.3} />
          <Vignette eskil={false} offset={0.25} darkness={0.6} />
        </EffectComposer>
      )}
    </>
  );
}

/** Rebuilds the engine model when the cameras or the files change. On an engine error the last valid model stays. */
function useEngineSync() {
  const shell = useApp((s) => s.shell);
  const scen = useApp((s) => s.scenarioRaw);
  const cams = useApp((s) => s.cams);
  useEffect(() => {
    if (!shell || !cams.length) return;
    const h = setTimeout(() => {
      try {
        const m = new EngineModel(shell as unknown as Record<string, unknown>, scen as Record<string, unknown> | null, cams as unknown as Record<string, unknown>[]);
        useApp.getState().set({ model: m, engineError: m.runError, validCams: cams });
      } catch (e) {
        useApp.getState().set({ engineError: toErr(e) });   // keep the old model, show the code
      }
    }, 60);
    return () => clearTimeout(h);
  }, [shell, scen, cams]);
}

export default function App() {
  const shell = useApp((s) => s.shell);
  const low = useApp((s) => s.lowQuality);
  useEngineSync();
  useEffect(() => {
    if (new URLSearchParams(location.search).get('quality') === 'low') useApp.getState().set({ lowQuality: true });
    Promise.all([
      fetch('./room-shell.json').then((r) => r.json() as Promise<Shell>),
      fetch('./scenario.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),   // absent scenario: no subjects
    ]).then(([j, scen]) => {
      const last = j.occluders.flatMap((o) => o.keyframes.map((k) => k.t));
      const end = scen ? Math.max(scen.durationSec ?? 0, ...(scen.subjects ?? []).flatMap((s: { frames: { t: number }[] }) => s.frames.map((f) => f.t))) : 0;
      useApp.getState().set({ shell: j, cams: j.cameras, scenarioRaw: scen, duration: Math.max(12, end, ...last) });
    });
  }, []);
  if (!shell) return <div className="loading">Loading room…</div>;
  return (
    <div className="app">
      <Canvas
        key={low ? 'low' : 'hq'}
        dpr={low ? 1 : [1, 1.5]}
        gl={{ antialias: !low, toneMapping: THREE.ACESFilmicToneMapping, preserveDrawingBuffer: true }}
        camera={{ near: 0.05, far: 60 }}
        onCreated={({ gl }) => { gl.localClippingEnabled = true; }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Suspense fallback={null}><Scene /></Suspense>
      </Canvas>
      <Hud actions={actions} />
    </div>
  );
}
