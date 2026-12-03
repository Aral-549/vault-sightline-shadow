import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { renderMode, useApp, type Camera, type Occluder } from './store';

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
  return new THREE.CanvasTexture(c);
}

/** points.bin: 16 B per point, float32 xyz + uint8 rgb + pad. Looks only; nothing is raycast against it. */
export function PointCloud() {
  if (renderMode() === 'boxes') return null;   // ?render=boxes: no scan points (the engine only uses boxes anyway)
  return <PointCloudInner />;
}

function PointCloudInner() {
  const shell = useApp((s) => s.shell)!;
  const low = useApp((s) => s.lowQuality);
  const geo = useMemo(() => new THREE.BufferGeometry(), []);
  useEffect(() => {
    let dead = false;
    fetch('./points.bin').then((r) => r.arrayBuffer()).then((buf) => {
      if (dead) return;
      const f = new THREE.InterleavedBuffer(new Float32Array(buf), 4);
      geo.setAttribute('position', new THREE.InterleavedBufferAttribute(f, 3, 0));
      const c = new THREE.InterleavedBuffer(new Uint8Array(buf), 16);
      geo.setAttribute('color', new THREE.InterleavedBufferAttribute(c, 3, 12, true));
      geo.computeBoundingSphere();
      useApp.getState().set({ loaded: true });
    });
    return () => { dead = true; };
  }, [geo]);
  const map = useMemo(dotTexture, []);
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
      <pointsMaterial size={low ? 0.03 : 0.024} vertexColors map={map} alphaTest={0.35} sizeAttenuation color="#d8dde3" />
    </points>
  );
}

/** Soft box shell: floor, and back-faces of walls/ceiling so the near walls drop away when orbiting. */
export function RoomShell() {
  const { shell } = useApp((s) => s.shell)!;
  const [w, h, d] = shell.size;
  return (
    <group>
      <mesh position={[w / 2, h / 2, d / 2]}>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color="#aab4c0" side={THREE.BackSide} transparent opacity={0.16} depthWrite={false} roughness={1} />
      </mesh>
      <lineSegments position={[w / 2, h / 2, d / 2]}>
        <edgesGeometry args={[new THREE.BoxGeometry(w, h, d)]} />
        <lineBasicMaterial color="#e6ebf0" transparent opacity={0.35} />
      </lineSegments>
      <mesh rotation-x={-Math.PI / 2} position={[w / 2, -0.002, d / 2]} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#2a323c" roughness={1} transparent opacity={0.55} depthWrite={false} />
      </mesh>
      <gridHelper args={[Math.max(w, d), Math.round(Math.max(w, d)), '#4a5560', '#2f3841']} position={[w / 2, 0.001, d / 2]} />
    </group>
  );
}

/** Furniture proxies: faint, hidden by toggle. They are guesses, so they are drawn as outlines. */
export function Proxies() {
  const { furniture } = useApp((s) => s.shell)!;
  const show = useApp((s) => s.showProxies);
  if (!show) return null;
  return (
    <group>
      {furniture.map((b) => {
        const size = b.max.map((v, i) => v - b.min[i]) as [number, number, number];
        const c = b.min.map((v, i) => v + size[i] / 2) as [number, number, number];
        return (
          <group key={b.id} position={c}>
            <mesh>
              <boxGeometry args={size} />
              <meshStandardMaterial color="#cfd6de" transparent opacity={0.07} depthWrite={false} />
            </mesh>
            <lineSegments>
              <edgesGeometry args={[new THREE.BoxGeometry(...size)]} />
              <lineBasicMaterial color="#ffffff" transparent opacity={0.28} />
            </lineSegments>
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
              <meshStandardMaterial color="#e8edf2" transparent opacity={0.5} roughness={0.8} />
            </mesh>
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
    </group>
  );
}
