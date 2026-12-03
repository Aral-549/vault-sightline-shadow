import { Suspense, useEffect, useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { EffectComposer, SSAO, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import { useApp, renderMode, type RoomShell as Shell } from './store';
import { CameraMarkers, CoveStrips, MovableOccluders, PointCloud, Proxies, RoomShell } from './Room';
import { Rig, actions } from './Rig';
import { SubjectLayer } from './SubjectLayer';
import { Shadows } from './Shadows';
import { Hud } from './Hud';
import { EngineModel, toErr } from './engineBridge';

/** Soft spot light from the ceiling centre pointing straight down; the only shadow caster. */
function SpotDown({ x, y, z }: { x: number; y: number; z: number }) {
  const target = useMemo(() => new THREE.Object3D(), []);
  target.position.set(x, 0, z);
  return (
    <>
      <primitive object={target} />
      <spotLight position={[x, y, z]} target={target} angle={1.0} penumbra={1} intensity={9} distance={9} decay={1.6} color="#e8f0ff"
        castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0005} shadow-radius={4} />
    </>
  );
}

function Scene() {
  const low = useApp((s) => s.lowQuality);
  const shell = useApp((s) => s.shell);
  const pbr = renderMode() === 'pbr';
  const extras = pbr && !low;   // ?quality=low: skin only, no shadow map, no extra lights, cove strips or cones
  const [w, h, d] = shell?.shell.size ?? [2.67, 2.7, 3.17];
  return (
    <>
      <color attach="background" args={['#10151b']} />
      <fog attach="fog" args={pbr ? ['#10151b', 14, 32] : ['#10151b', 9, 20]} />
      <hemisphereLight args={['#dfe7f0', '#2a323c', pbr ? 1.6 : 0.9]} />
      <directionalLight position={[3, 5, 2]} intensity={pbr ? 0.9 : 0.8} />
      {extras && (
        <>
          <SpotDown x={w / 2} y={h - 0.15} z={d / 2} />
          <pointLight position={[w * 0.2, h * 0.7, d * 0.25]} intensity={1.2} distance={7} decay={2} color="#ffb066" />
          <CoveStrips />
        </>
      )}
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
        shadows={renderMode() === 'pbr' && !low ? 'soft' : false}
        onCreated={({ gl }) => { gl.localClippingEnabled = true; if (renderMode() === 'pbr') gl.toneMappingExposure = 1.18; }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Suspense fallback={null}><Scene /></Suspense>
      </Canvas>
      <Hud actions={actions} />
    </div>
  );
}
