import { Suspense, useEffect, useMemo } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { EffectComposer, SSAO, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import { useApp, renderMode, type RoomShell as Shell, type SceneMeta } from './store';
import { CameraMarkers, CoveStrips, MovableOccluders, PointCloud, Proxies, RoomShell, ScanUniformDriver } from './Room';
import { Rig, actions } from './Rig';
import { SubjectLayer } from './SubjectLayer';
import { TrackedObjectsLayer } from './TrackedObjectsLayer';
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
      <spotLight position={[x, y, z]} target={target} angle={1.0} penumbra={1} intensity={16} distance={9} decay={1.6} color="#e8f0ff"
        castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0005} shadow-radius={4} />
    </>
  );
}

/** Small generated room (dark box, a cool ceiling panel, a warm strip, two soft wall panels) baked once with PMREM so metal has something to reflect. No HDR file, offline. */
function ProceduralEnv() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const env = new THREE.Scene();
    const bm = (c: string) => new THREE.MeshBasicMaterial({ color: c, side: THREE.BackSide, toneMapped: false });
    env.add(new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), bm('#3a4656')));
    const panel = (c: string, w: number, h: number, p: [number, number, number], r: [number, number, number]) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c), toneMapped: false, side: THREE.DoubleSide }));
      m.position.set(...p); m.rotation.set(...r); env.add(m);
    };
    panel('#ffffff', 4, 4, [0, 2.9, 0], [Math.PI / 2, 0, 0]);
    panel('#ffb066', 8, 0.3, [0, 2.6, -4.9], [0, 0, 0]);
    panel('#9fb8d8', 3, 2, [4.9, 0.5, 0], [0, -Math.PI / 2, 0]);
    panel('#c8d4e4', 3, 2, [-4.9, 0.5, 0], [0, Math.PI / 2, 0]);
    const pm = new THREE.PMREMGenerator(gl);
    const rt = pm.fromScene(env, 0.04);
    scene.environment = rt.texture;
    env.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); });
    pm.dispose();
    return () => { scene.environment = null; rt.dispose(); };
  }, [gl, scene]);
  return null;
}

function Scene() {
  const low = useApp((s) => s.lowQuality);
  const shell = useApp((s) => s.shell);
  const scanAnalysis = useApp((s) => s.scanAnalysis);
  const pbr = renderMode() === 'pbr';
  const hasGlb = !!shell?.generator?.sceneGlb && renderMode() === 'scan';
  const extras = pbr && !low;   // ?quality=low: skin only, no shadow map, no extra lights, cove strips or cones
  const [w, h, d] = shell?.shell.size ?? [2.67, 2.7, 3.17];
  const maxDim = Math.max(w, h, d);
  const bg = scanAnalysis ? '#070f1d' : '#10151b';
  return (
    <>
      <ScanUniformDriver />
      <color attach="background" args={[bg]} />
      <fog attach="fog" args={pbr || hasGlb ? [bg, Math.max(14, maxDim * 1.4), Math.max(32, maxDim * 2.8)] : [bg, 9, 20]} />
      <hemisphereLight args={['#eef4fa', '#465260', pbr ? 2.4 : hasGlb ? 1.9 : 0.9]} />
      <directionalLight position={[3, 6, 3]} intensity={pbr ? 1.5 : hasGlb ? 1.05 : 0.8} />
      {hasGlb && !pbr && <directionalLight position={[-4, 5, -4]} intensity={0.65} color="#dbeafe" />}
      {extras && (
        <>
          <ProceduralEnv />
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
      <TrackedObjectsLayer />
      <Rig />
      {!low && pbr && (
        <EffectComposer multisampling={0} stencilBuffer={true}>
          <SSAO samples={16} radius={0.08} intensity={3} luminanceInfluence={0.6} bias={0.08} worldDistanceThreshold={8} worldDistanceFalloff={4} worldProximityThreshold={0.5} worldProximityFalloff={0.3} />
          <Vignette eskil={false} offset={0.25} darkness={0.6} />
        </EffectComposer>
      )}
      {!low && !pbr && (
        <EffectComposer multisampling={0} stencilBuffer={true}>
          <Vignette eskil={false} offset={0.25} darkness={0.45} />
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
        const cur = useApp.getState();
        let nextDummyPos = cur.dummyPos;
        const [w, , d] = m.scene.shell.max;
        const tMs = Math.round(cur.time * 1000);
        const pickOpenSpot = () => {
          const cx = w / 2, cz = d / 2;
          const cands: [number, number, number][] = [[cx, 0, cz]];
          for (let r = 0.5; r <= Math.max(w, d) * 0.45; r += 0.5) {
            for (let a = 0; a < 12; a++) {
              const ang = (a / 12) * Math.PI * 2;
              cands.push([cx + Math.cos(ang) * r, 0, cz + Math.sin(ang) * r]);
            }
          }
          let fallback: [number, number, number] | null = null;
          for (const c of cands) {
            try {
              const st = m.stepDummy(c, [0, 0], tMs);
              if (st.blockerId === null) {
                if (!fallback) fallback = st.pos;
                if (m.probeDummy(st.pos, cur.dummyYawDeg, tMs).observed) return st.pos;
              }
            } catch { /* try next */ }
          }
          return fallback ?? [cx, m.scene.shell.min[1], cz];
        };
        if (!cur.model) {
          nextDummyPos = pickOpenSpot();
        } else {
          try {
            nextDummyPos = m.stepDummy(cur.dummyPos, [0, 0], tMs).pos;
          } catch {
            nextDummyPos = pickOpenSpot();
          }
        }
        useApp.getState().set({ model: m, engineError: m.runError, validCams: cams, dummyPos: nextDummyPos });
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
  const view = useApp((s) => s.view);
  const scanAnalysis = useApp((s) => s.scanAnalysis);
  const sceneId = useApp((s) => s.sceneId);
  useEngineSync();
  useEffect(() => {
    fetch('./scenes/index.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((list: SceneMeta[]) => { if (Array.isArray(list)) useApp.getState().set({ scenes: list }); })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (new URLSearchParams(location.search).get('quality') === 'low') useApp.getState().set({ lowQuality: true });
    let dead = false;
    const base = sceneId === 'default' ? './' : `./scenes/${encodeURIComponent(sceneId)}/`;
    useApp.getState().set({ loaded: false, time: 0, playing: false, peeled: false, scanAnalysis: false, camIdx: 0, povActor: '', model: null });
    Promise.all([
      fetch(`${base}room-shell.json`).then((r) => r.json() as Promise<Shell>),
      fetch(`${base}scenario.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([j, scen]) => {
      if (dead) return;
      const last = j.occluders.flatMap((o) => o.keyframes.map((k) => k.t));
      const end = scen ? Math.max(scen.durationSec ?? 0, ...(scen.subjects ?? []).flatMap((s: { frames: { t: number }[] }) => s.frames.map((f) => f.t))) : 0;
      const firstSubj = scen?.subjects?.[0]?.id ?? '';
      useApp.getState().set({ shell: j, cams: j.cameras, scenarioRaw: scen, povActor: firstSubj, duration: Math.max(12, end, ...last) });
    });
    return () => { dead = true; };
  }, [sceneId]);
  if (!shell) return <div className="loading">Loading room…</div>;
  return (
    <div className={view === 'free' || scanAnalysis ? 'app detroit' : 'app'}>
      <Canvas
        key={low ? 'low' : 'hq'}
        dpr={low ? 1 : [1, 1.5]}
        gl={{ antialias: !low, stencil: true, toneMapping: THREE.ACESFilmicToneMapping, preserveDrawingBuffer: true }}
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
