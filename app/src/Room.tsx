import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { reducedMotion, renderMode, useApp, type Camera, type Occluder } from './store';
import { FLOOR_PBR, METAL_PBR, WALL_PBR, floorTexture, metalTexture, wallTexture } from './pbrTextures';

export const scanShaderUniforms = {
  uScan: { value: 0 },
  uTime: { value: 0 },
};

export function ScanUniformDriver() {
  useFrame(({ clock }, dt) => {
    const target = useApp.getState().scanAnalysis ? 1 : 0;
    if (reducedMotion()) {
      scanShaderUniforms.uScan.value = target;
      scanShaderUniforms.uTime.value = 0;
    } else {
      const k = 1 - Math.exp(-10 * Math.min(dt, 0.1));
      scanShaderUniforms.uScan.value += (target - scanShaderUniforms.uScan.value) * k;
      scanShaderUniforms.uTime.value = clock.elapsedTime;
    }
  });
  return null;
}

function makeLidarScanMaterial(src: THREE.Material, maxAniso: number): THREE.MeshBasicMaterial {
  const std = src as THREE.MeshStandardMaterial & THREE.MeshBasicMaterial;
  if (std.map) {
    std.map.anisotropy = maxAniso;
    std.map.needsUpdate = true;
  }
  const mat = new THREE.MeshBasicMaterial({
    map: std.map ?? null,
    color: std.map ? new THREE.Color('#ffffff') : std.color ? std.color.clone() : new THREE.Color('#cfd6de'),
    vertexColors: !!std.vertexColors,
    side: std.side ?? THREE.FrontSide,
    transparent: !!std.transparent,
    opacity: std.opacity ?? 1,
    toneMapped: false,
  });
  mat.customProgramCacheKey = () => 'lidar-connor-base-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uScan = scanShaderUniforms.uScan;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uScan;`,
      )
      .replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        if ( uScan > 0.002 ) {
          // Dim room texture into deep slate-indigo in Blue World so cyan triangle wireframe pops sharply
          float lum = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
          vec3 deepNavy = mix( vec3( 0.012, 0.025, 0.055 ), vec3( 0.045, 0.095, 0.185 ), clamp( lum, 0.0, 1.0 ) );
          gl_FragColor.rgb = mix( gl_FragColor.rgb, deepNavy, uScan );
        }`,
      );
  };
  return mat;
}

function makeBlueWireMaterial(): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: '#3cc8ff',
    wireframe: true,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  mat.customProgramCacheKey = () => 'lidar-sentry-wire-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWireWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vWireWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWireWorldPos;`,
      )
      .replace(
        '#include <opaque_fragment>',
        `vec3 deepBlue = vec3( 0.10, 0.26, 1.0 );
        vec3 cyanGlow = vec3( 0.28, 0.86, 1.0 );
        vec3 wireCol = mix( deepBlue, cyanGlow, smoothstep( 0.0, 2.6, vWireWorldPos.y ) );
        gl_FragColor = vec4( wireCol * 0.92, diffuseColor.a );`,
      );
  };
  return mat;
}

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
  return new THREE.CanvasTexture(c);
}

class GlbErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/** points.bin: 16 B per point, float32 xyz + uint8 rgb + pad. Or scene.glb textured LiDAR scan mesh when generator.sceneGlb is set. Looks only; nothing is raycast against it. */
export function PointCloud() {
  const mode = renderMode();
  const sceneId = useApp((s) => s.sceneId);
  const sceneGlb = useApp((s) => s.shell?.generator?.sceneGlb);
  useEffect(() => { if (mode === 'pbr' || mode === 'boxes') useApp.getState().set({ loaded: true }); }, [mode]);
  if (mode !== 'scan' && mode !== 'points') return null;
  if (mode === 'scan' && sceneGlb) {
    return (
      <GlbErrorBoundary key={`${sceneId}:${sceneGlb}`} fallback={<PointCloudInner />}>
        <RoomMesh glbName={sceneGlb} />
      </GlbErrorBoundary>
    );
  }
  return <PointCloudInner />;
}

function RoomMesh({ glbName }: { glbName: string }) {
  const sceneId = useApp((s) => s.sceneId);
  const scanAnalysis = useApp((s) => s.scanAnalysis);
  const { gl } = useThree();
  const url = sceneId === 'default' ? `./${glbName}` : `./scenes/${encodeURIComponent(sceneId)}/${glbName}`;
  const gltf = useGLTF(url);
  const { cloned, wireClone, wireMat, createdMats } = useMemo(() => {
    const c = gltf.scene.clone(true);
    const wc = gltf.scene.clone(true);
    const wm = makeBlueWireMaterial();
    const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
    const mats: THREE.Material[] = [wm];
    const cache = new Map<THREE.Material, THREE.Material>();
    c.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = false;
      m.receiveShadow = false;
      const remap = (src: THREE.Material) => {
        let out = cache.get(src);
        if (!out) {
          out = makeLidarScanMaterial(src, maxAniso);
          cache.set(src, out);
          mats.push(out);
        }
        return out;
      };
      m.material = Array.isArray(m.material) ? m.material.map(remap) : remap(m.material);
    });
    wc.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = wm;
      m.renderOrder = 1;
      m.frustumCulled = false;
    });
    return { cloned: c, wireClone: wc, wireMat: wm, createdMats: mats };
  }, [gltf, gl]);
  useEffect(() => {
    useApp.getState().set({ loaded: true });
    return () => {
      cloned.clear();
      wireClone.clear();
      void wireMat;
      createdMats.forEach((mt) => mt.dispose());
    };
  }, [cloned, wireClone, wireMat, createdMats]);
  return (
    <group>
      <primitive object={cloned} />
      <primitive object={wireClone} visible={scanAnalysis} />
    </group>
  );
}

function PointCloudInner() {
  const shell = useApp((s) => s.shell)!;
  const sceneId = useApp((s) => s.sceneId);
  const low = useApp((s) => s.lowQuality);
  const scan = useApp((s) => s.scanAnalysis);
  const geo = useMemo(() => new THREE.BufferGeometry(), []);
  useEffect(() => {
    let dead = false;
    const url = sceneId === 'default' ? './points.bin' : `./scenes/${encodeURIComponent(sceneId)}/points.bin`;
    fetch(url).then((r) => {
      if (!r.ok) throw new Error(`points missing (${r.status})`);
      return r.arrayBuffer();
    }).then((buf) => {
      if (dead) return;
      const f = new THREE.InterleavedBuffer(new Float32Array(buf), 4);
      geo.setAttribute('position', new THREE.InterleavedBufferAttribute(f, 3, 0));
      const c = new THREE.InterleavedBuffer(new Uint8Array(buf), 16);
      geo.setAttribute('color', new THREE.InterleavedBufferAttribute(c, 3, 12, true));
      geo.computeBoundingSphere();
      useApp.getState().set({ loaded: true });
    }).catch(() => {
      if (!dead) useApp.getState().set({ loaded: true });
    });
    return () => { dead = true; };
  }, [geo, sceneId]);
  const map = useMemo(dotTexture, []);
  useEffect(() => () => { geo.dispose(); map.dispose(); }, [geo, map]);
  const t = shell.pointsTransform;
  const m = useMemo(() => {
    const R = t.rotation3x3, s = t.scale, q = t.translation;
    return new THREE.Matrix4().set(
      s * R[0][0], s * R[0][1], s * R[0][2], q[0],
      s * R[1][0], s * R[1][1], s * R[1][2], q[1],
      s * R[2][0], s * R[2][1], s * R[2][2], q[2], 0, 0, 0, 1);
  }, [t]);
  return (
    <points geometry={geo} matrix={m} matrixAutoUpdate={false} frustumCulled={false}>
      <pointsMaterial size={low ? 0.032 : 0.028} vertexColors map={map} alphaTest={0.25} sizeAttenuation color={scan ? '#4cc9f0' : '#ffffff'} />
    </points>
  );
}

/** Soft box shell: floor, and back-faces of walls/ceiling so the near walls drop away when orbiting. */
export function RoomShell() {
  return renderMode() === 'pbr' ? <PbrShell /> : <BoxShell />;
}

/** Same plane as an engine Surface in Shadows.tsx (origin, u, v, inward normal), winding matched to the normal so FrontSide culls the near wall when orbiting outside. UVs are metres. */
function planeGeo(origin: number[], u: number[], v: number[], n: number[], lift = 0) {
  const o = origin.map((x, k) => x + n[k] * lift);
  const p = (a: number, b: number) => [0, 1, 2].map((k) => o[k] + u[k] * a + v[k] * b);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...p(0, 0), ...p(1, 0), ...p(1, 1), ...p(0, 1)], 3));
  const lu = Math.hypot(...u), lv = Math.hypot(...v);
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, lu, 0, lu, lv, 0, lv], 2));
  const cx = u[1] * v[2] - u[2] * v[1], cy = u[2] * v[0] - u[0] * v[2], cz = u[0] * v[1] - u[1] * v[0];
  g.setIndex(cx * n[0] + cy * n[1] + cz * n[2] >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
  g.computeVertexNormals();
  return g;
}

/** Stylised PBR floor and walls from room-shell.json. No ceiling (none was scanned). Skin only: Shadows.tsx draws on top. */
function PbrShell() {
  const { shell } = useApp((s) => s.shell)!;
  const [w, h, d] = shell.size;
  const t = useMemo(() => ({ floor: floorTexture(), wall: wallTexture() }), []);
  useEffect(() => () => { t.floor.dispose(); t.wall.dispose(); }, [t]);
  const faces = useMemo(() => {
    const W: [string, number[], number[], number[], number[]][] = [
      ['wall-x0', [0, 0, 0], [0, 0, d], [0, h, 0], [1, 0, 0]],
      ['wall-x1', [w, 0, 0], [0, 0, d], [0, h, 0], [-1, 0, 0]],
      ['wall-z0', [0, 0, 0], [w, 0, 0], [0, h, 0], [0, 0, 1]],
      ['wall-z1', [0, 0, d], [w, 0, 0], [0, h, 0], [0, 0, -1]],
    ];
    return {
      floor: planeGeo([0, 0, 0], [w, 0, 0], [0, 0, d], [0, 1, 0]),
      walls: W.map(([id, o, u, v, n]) => ({ id, geo: planeGeo(o, u, v, n), base: planeGeo(o, u, [0, 0.09, 0], n, 0.004) })),
    };
  }, [w, h, d]);
  useEffect(() => () => { faces.floor.dispose(); faces.walls.forEach((x) => { x.geo.dispose(); x.base.dispose(); }); }, [faces]);
  return (
    <group>
      <mesh geometry={faces.floor} receiveShadow>
        <meshStandardMaterial map={t.floor} color="#ffffff" side={THREE.FrontSide} {...FLOOR_PBR} />
      </mesh>
      {faces.walls.map((x) => (
        <group key={x.id}>
          <mesh geometry={x.geo} receiveShadow>
            <meshStandardMaterial map={t.wall} color="#ffffff" side={THREE.FrontSide} {...WALL_PBR} />
          </mesh>
          <mesh geometry={x.base}>
            <meshStandardMaterial color="#0d1118" side={THREE.FrontSide} roughness={0.6} metalness={0.3} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Warm LED cove strips along the top of the four walls. They only glow: no light or shadow caster. Pulse is off under reduced motion. */
export function CoveStrips() {
  const { shell } = useApp((s) => s.shell)!;
  const [w, h, d] = shell.size;
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffb066', toneMapped: false, side: THREE.FrontSide }), []);
  const base = useMemo(() => new THREE.Color('#ffb066'), []);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(({ clock }) => {
    mat.color.copy(base).multiplyScalar(reducedMotion() ? 0.9 : 0.8 + 0.1 * Math.sin(clock.elapsedTime * 1.2));
  });
  const y = h - 0.07, e = 0.03, t = 0.02;
  // Inward-facing planes (FrontSide, same winding rule as the walls): a strip drops away together with its wall when orbiting outside.
  const geos = useMemo(() => [
    planeGeo([0, y, e], [w, 0, 0], [0, t, 0], [0, 0, 1]),
    planeGeo([0, y, d - e], [w, 0, 0], [0, t, 0], [0, 0, -1]),
    planeGeo([e, y, 0], [0, 0, d], [0, t, 0], [1, 0, 0]),
    planeGeo([w - e, y, 0], [0, 0, d], [0, t, 0], [-1, 0, 0]),
  ], [w, y, d]);
  useEffect(() => () => geos.forEach((g) => g.dispose()), [geos]);
  return (
    <group>
      {geos.map((g, i) => <mesh key={i} geometry={g} material={mat} />)}
    </group>
  );
}

function BoxShell() {
  const { shell, generator } = useApp((s) => s.shell)!;
  const hasGlb = !!generator?.sceneGlb && renderMode() === 'scan';
  const scan = useApp((s) => s.scanAnalysis);
  const [w, h, d] = shell.size;
  return (
    <group>
      {!hasGlb && (
        <mesh position={[w / 2, h / 2, d / 2]}>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={scan ? '#1e3a5f' : '#8fa0b5'} side={THREE.BackSide} transparent opacity={scan ? 0.08 : 0.05} depthWrite={false} roughness={1} />
        </mesh>
      )}
      <lineSegments position={[w / 2, h / 2, d / 2]}>
        <edgesGeometry args={[new THREE.BoxGeometry(w, h, d)]} />
        <lineBasicMaterial color={scan ? '#38bdf8' : '#94a3b8'} transparent opacity={scan ? 0.36 : hasGlb ? 0.14 : 0.22} />
      </lineSegments>
      {!hasGlb && (
        <>
          <mesh rotation-x={-Math.PI / 2} position={[w / 2, -0.002, d / 2]} receiveShadow>
            <planeGeometry args={[w, d]} />
            <meshStandardMaterial color="#1a2029" roughness={1} transparent opacity={0.4} depthWrite={false} />
          </mesh>
          <gridHelper args={[Math.max(w, d), Math.round(Math.max(w, d)), '#4a5560', '#2f3841']} position={[w / 2, 0.001, d / 2]} />
        </>
      )}
    </group>
  );
}

type V3 = [number, number, number];
type Mat = 'metal' | 'frame' | 'fabric' | 'plaid' | 'wood' | 'panel' | 'dark';
/** One part of a styled furniture box: lo/hi are corners in metres from the box's min corner. Always inside the box. */
type Part = [V3, V3, Mat];

/** Stylised look per real furniture label (room-shell.json). Visual only: the engine still sees the single box. All parts stay inside the box bounds. */
function partsFor(b: { id: string }, [sx, sy, sz]: V3): Part[] {
  const inset = (n: number) => Math.min(n, sx / 4, sz / 4);
  if (b.id.startsWith('bed')) {
    const fh = sy * 0.4, i = inset(0.02);   // frame, then a soft mattress on top
    return [[[0, 0, 0], [sx, fh, sz], 'frame'], [[i, fh, i], [sx - i, sy, sz - i], b.id === 'bed_b' ? 'plaid' : 'fabric']];
  }
  if (b.id === 'desk') {
    const l = 0.05, i = 0.02, top = sy - 0.04;   // top slab and four legs
    return [
      [[0, top, 0], [sx, sy, sz], 'wood'],
      ...[[i, i], [sx - i - l, i], [i, sz - i - l], [sx - i - l, sz - i - l]].map(([x, z]): Part => [[x, 0, z], [x + l, top, z + l], 'frame']),
    ];
  }
  if (b.id === 'chair') {
    const l = 0.03, st = sy * 0.43;   // seat, back on the min-z side, four legs
    return [
      [[0, st, 0], [sx, st + 0.05, sz], 'fabric'],
      [[0, st + 0.05, 0], [sx, sy, 0.04], 'fabric'],
      ...[[0, 0], [sx - l, 0], [0, sz - l], [sx - l, sz - l]].map(([x, z]): Part => [[x, 0, z], [x + l, st, z + l], 'frame']),
    ];
  }
  if (b.id === 'wardrobe') {
    // The movable door (MovableOccluders) covers the first 0.55 m of the front. Two panel doors fill the rest; the body sits 12 mm behind.
    const f = 0.012, x0 = 0.56, g = 0.004, wd = (sx - x0 - 0.01 - g) / 2;
    return [
      [[0, 0, f], [sx, sy, sz], 'metal'],
      [[0, 0, 0], [0.55, sy, f], 'dark'],
      [[x0, 0.01, 0], [x0 + wd, sy - 0.01, f], 'panel'],
      [[x0 + wd + g, 0.01, 0], [sx - 0.01, sy - 0.01, f], 'panel'],
    ];
  }
  return [[[0, 0, 0], [sx, sy, sz], 'metal']];
}

/** Furniture proxies. points/boxes: faint outlines, hidden by the toggle. pbr: always solid; the toggle only shows or hides the white edges. */
export function Proxies() {
  const { furniture } = useApp((s) => s.shell)!;
  const show = useApp((s) => s.showProxies);
  const pbr = renderMode() === 'pbr';
  const mats = useMemo(() => {
    if (!pbr) return null;
    const metal = metalTexture();
    const m = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
    return {
      tex: metal,
      metal: m({ map: metal, color: '#ffffff', ...METAL_PBR }),
      frame: m({ color: '#2b3038', roughness: 0.45, metalness: 0.8 }),
      fabric: m({ color: '#45546a', roughness: 0.95, metalness: 0 }),
      plaid: m({ color: '#7a2431', roughness: 0.95, metalness: 0 }),
      wood: m({ color: '#6a5039', roughness: 0.55, metalness: 0.05 }),
      panel: m({ color: '#3d4859', roughness: 0.4, metalness: 0.75 }),
      dark: m({ color: '#0e1217', roughness: 0.8, metalness: 0.2 }),
    };
  }, [pbr]);
  useEffect(() => () => { if (mats) { mats.tex.dispose(); (Object.values(mats) as unknown[]).forEach((x) => x instanceof THREE.Material && x.dispose()); } }, [mats]);
  if (!pbr && !show) return null;
  return (
    <group>
      {furniture.map((b) => {
        const size = b.max.map((v, i) => v - b.min[i]) as V3;
        const c = b.min.map((v, i) => v + size[i] / 2) as V3;
        return (
          <group key={b.id} position={c}>
            {mats
              ? partsFor(b, size).map(([lo, hi, k], i) => {
                const s = hi.map((v, j) => v - lo[j]) as V3;
                const p = lo.map((v, j) => v + s[j] / 2 - size[j] / 2) as V3;
                return (
                  <mesh key={i} position={p} material={mats[k]} castShadow receiveShadow>
                    <boxGeometry args={s} />
                  </mesh>
                );
              })
              : (
                <mesh>
                  <boxGeometry args={size} />
                  <meshStandardMaterial color="#cfd6de" transparent opacity={0.07} depthWrite={false} />
                </mesh>
              )}
            {show && (
              <lineSegments>
                <edgesGeometry args={[new THREE.BoxGeometry(...size)]} />
                <lineBasicMaterial color="#ffffff" transparent opacity={0.28} />
              </lineSegments>
            )}
          </group>
        );
      })}
    </group>
  );
}

function doorAngle(o: Occluder, t: number) {
  const k = o.keyframes;
  if (t <= k[0].t) return k[0].rotYDeg;
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i].t) {
      const u = (t - k[i - 1].t) / (k[i].t - k[i - 1].t);
      const e = u * u * (3 - 2 * u);
      return k[i - 1].rotYDeg + (k[i].rotYDeg - k[i - 1].rotYDeg) * e;
    }
  }
  return k[k.length - 1].rotYDeg;
}

/** Movable occluders (wardrobe door), driven by the master clock. */
export function MovableOccluders() {
  const { occluders } = useApp((s) => s.shell)!;
  const refs = useMemo(() => occluders.map(() => ({ current: null as THREE.Group | null })), [occluders]);
  const pbr = renderMode() === 'pbr';
  const metal = useMemo(() => (pbr ? metalTexture() : null), [pbr]);
  useEffect(() => () => metal?.dispose(), [metal]);
  useFrame(() => {
    const t = useApp.getState().time;
    occluders.forEach((o, i) => {
      const g = refs[i].current;
      if (g) g.rotation.y = THREE.MathUtils.degToRad(doorAngle(o, t));
    });
  });
  return (
    <>
      {occluders.map((o, i) => {
        const size = o.localMax.map((v, j) => v - o.localMin[j]) as [number, number, number];
        const c = o.localMin.map((v, j) => v + size[j] / 2) as [number, number, number];
        return (
          <group key={o.id} position={o.pivot} ref={(g) => { refs[i].current = g; }}>
            <mesh position={c} castShadow>
              <boxGeometry args={size} />
              {pbr
                ? <meshStandardMaterial map={metal} color="#ffffff" {...METAL_PBR} />
                : <meshStandardMaterial color="#e8edf2" transparent opacity={0.5} roughness={0.8} />}
            </mesh>
            {pbr && (
              // Handle: visual only (never in the engine, no effect on visibility). Same pivot group, 5 mm proud of the room-facing
              // face of the slab (local z = localMin[2], the side the leaf opens towards), so it shows and turns with the door.
              <mesh position={[o.localMax[0] - 0.06, o.localMin[1] + size[1] * 0.5, o.localMin[2] - 0.0025]} castShadow>
                <boxGeometry args={[0.03, 0.2, 0.005]} />
                <meshStandardMaterial color="#b08d4a" roughness={0.3} metalness={0.9} />
              </mesh>
            )}
          </group>
        );
      })}
    </>
  );
}

/** Camera markers. With the planner open they can be dragged on their mount plane; the engine then recomputes. */
export function CameraMarkers() {
  const cams = useApp((s) => s.cams);
  const view = useApp((s) => s.view);
  const idx = useApp((s) => s.camIdx);
  const peeled = useApp((s) => s.peeled);
  const planner = useApp((s) => s.plannerOpen);
  return (
    <>
      {cams.map((c, i) => {
        if (view === 'cctv' && !peeled && i === idx) return null;
        return <Marker key={c.id} cam={c} active={i === idx} draggable={planner} />;
      })}
    </>
  );
}

const plane = new THREE.Plane();
const hit = new THREE.Vector3();

function Marker({ cam: c, active, draggable }: { cam: Camera; active: boolean; draggable: boolean }) {
  const dragging = useRef(false);
  const showCones = useApp((s) => s.showCones);
  const lowQ = useApp((s) => s.lowQuality);
  const cone = showCones && !lowQ;
  const coneGeo = useMemo(() => {
    const L = 3, hy = Math.tan(THREE.MathUtils.degToRad(c.fovDeg / 2)) * L, hx = hy * (16 / 9);
    const q = [[-hx, -hy, -L], [hx, -hy, -L], [hx, hy, -L], [-hx, hy, -L]];
    const pos = [0, 1, 2, 3].flatMap((i) => [0, 0, 0, ...q[i], ...q[(i + 1) % 4]]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
  }, [c.fovDeg]);
  useEffect(() => () => coneGeo.dispose(), [coneGeo]);
  const rot = useMemo(() => new THREE.Euler(THREE.MathUtils.degToRad(c.pitchDeg), THREE.MathUtils.degToRad(c.yawDeg), 0, 'YXZ'), [c.pitchDeg, c.yawDeg]);
  const geo = useMemo(() => {
    const half = THREE.MathUtils.degToRad(c.fovDeg / 2);
    const L = 0.9, hy = Math.tan(half) * L, hx = hy * (16 / 9);
    const pts = [[0, 0, 0], [-hx, -hy, -L], [hx, -hy, -L], [hx, hy, -L], [-hx, hy, -L]].map((p) => new THREE.Vector3(...(p as [number, number, number])));
    return new THREE.BufferGeometry().setFromPoints([0, 1, 0, 2, 0, 3, 0, 4, 1, 2, 2, 3, 3, 4, 4, 1].map((k) => pts[k]));
  }, [c.fovDeg]);
  return (
    <group position={c.position} rotation={rot}>
      <mesh
        onPointerDown={(e) => {
          if (!draggable) return;
          e.stopPropagation();
          (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
          dragging.current = true;
          useApp.getState().set({ dragging: true });
        }}
        onPointerMove={(e) => {
          if (!dragging.current) return;
          plane.set(new THREE.Vector3(0, 1, 0), -c.position[1]);   // the mount stays at its height
          if (!e.ray.intersectPlane(plane, hit)) return;
          const s = useApp.getState();
          s.set({ cams: s.cams.map((k) => (k.id === c.id ? { ...k, position: [hit.x, c.position[1], hit.z] } : k)) });
        }}
        onPointerUp={(e) => {
          dragging.current = false;
          (e.target as unknown as Element).releasePointerCapture?.(e.pointerId);
          useApp.getState().set({ dragging: false });
        }}
      >
        <sphereGeometry args={[draggable ? 0.16 : 0.05, 16, 12]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={draggable ? 0.55 : 1} />
      </mesh>
      <lineSegments geometry={geo}>
        <lineBasicMaterial color="#ffffff" transparent opacity={active ? 0.7 : 0.35} />
      </lineSegments>
      {cone && (
        <mesh geometry={coneGeo} renderOrder={1}>
          <meshBasicMaterial color="#cfe2ff" transparent opacity={0.07} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}
