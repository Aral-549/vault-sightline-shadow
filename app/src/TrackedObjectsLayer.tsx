import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { OBJECT_PALETTE } from './DetroitMaterial';
import { useApp } from './store';
import type { TrackedObjectState } from './engineBridge';

const OBJ_D2R = Math.PI / 180;

function clusterDotTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(8, 8, 7, 0, Math.PI * 2);
  g.fill();
  return new THREE.CanvasTexture(c);
}

function buildClusterGeometry(pointsRel: number[]): { ptsGeo: THREE.BufferGeometry; hullGeo: ConvexGeometry | null; edgeGeo: THREE.EdgesGeometry | null } {
  const ptsGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.Float32BufferAttribute(pointsRel, 3);
  ptsGeo.setAttribute('position', posAttr);
  ptsGeo.computeBoundingSphere();

  const vecs: THREE.Vector3[] = [];
  for (let i = 0; i + 2 < pointsRel.length; i += 3) {
    vecs.push(new THREE.Vector3(pointsRel[i], pointsRel[i + 1], pointsRel[i + 2]));
  }
  let hullGeo: ConvexGeometry | null = null;
  let edgeGeo: THREE.EdgesGeometry | null = null;
  if (vecs.length >= 4) {
    try {
      hullGeo = new ConvexGeometry(vecs);
      edgeGeo = new THREE.EdgesGeometry(hullGeo, 20);
    } catch {
      hullGeo?.dispose();
      hullGeo = null;
      edgeGeo = null;
    }
  }
  return { ptsGeo, hullGeo, edgeGeo };
}

function ObservedObjectMesh({ state }: { state: TrackedObjectState }) {
  const scanAnalysis = useApp((s) => s.scanAnalysis);

  const wireMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: OBJECT_PALETTE.edge,
        wireframe: true,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  );
  const tintMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: OBJECT_PALETTE.fill,
        transparent: true,
        opacity: 0.08,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [],
  );
  const dotTex = useMemo(clusterDotTex, []);
  const boxWireGeo = useMemo(() => new THREE.BoxGeometry(1, 1, 1, 5, 5, 5), []);
  const boxEdgeGeo = useMemo(() => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    return edges;
  }, []);

  const clusterGeos = useMemo(() => {
    if (state.geometry?.kind !== 'cluster' || !state.geometry.pointsRel.length) return null;
    return buildClusterGeometry(state.geometry.pointsRel);
  }, [state.geometry]);

  useEffect(
    () => () => {
      wireMat.dispose();
      tintMat.dispose();
      dotTex.dispose();
      boxWireGeo.dispose();
      boxEdgeGeo.dispose();
      clusterGeos?.ptsGeo.dispose();
      clusterGeos?.hullGeo?.dispose();
      clusterGeos?.edgeGeo?.dispose();
    },
    [wireMat, tintMat, dotTex, boxWireGeo, boxEdgeGeo, clusterGeos],
  );

  useFrame(() => {
    wireMat.opacity = scanAnalysis ? 0.56 : 0.24;
    tintMat.opacity = scanAnalysis ? 0.03 : 0.08;
  });

  if (!state.observed || !state.pos) return null;
  const [sx, sy, sz] = state.size;
  const [px, py, pz] = state.pos;

  if (clusterGeos) {
    return (
      <group position={[px, py, pz]} rotation={[0, state.yawDeg * OBJ_D2R, 0]}>
        <points geometry={clusterGeos.ptsGeo} renderOrder={6}>
          <pointsMaterial color={OBJECT_PALETTE.edge} size={0.042} map={dotTex} alphaTest={0.2} sizeAttenuation toneMapped={false} />
        </points>
        {clusterGeos.hullGeo && (
          <mesh geometry={clusterGeos.hullGeo} material={tintMat} renderOrder={4} />
        )}
        {clusterGeos.hullGeo && (
          <mesh geometry={clusterGeos.hullGeo} material={wireMat} renderOrder={5} />
        )}
        {clusterGeos.edgeGeo && (
          <lineSegments geometry={clusterGeos.edgeGeo} renderOrder={6}>
            <lineBasicMaterial color={OBJECT_PALETTE.edge} transparent opacity={0.92} toneMapped={false} />
          </lineSegments>
        )}
        <Html position={[0, sy + 0.12, 0]} center zIndexRange={[5, 0]}>
          <div className="pinlabel obj">
            {state.label.toUpperCase()}
            {state.heldBySubjectId ? ' · held' : ''}
          </div>
        </Html>
      </group>
    );
  }

  return (
    <group position={[px, py + sy * 0.5, pz]} rotation={[0, state.yawDeg * OBJ_D2R, 0]}>
      <mesh material={tintMat} scale={[sx, sy, sz]} renderOrder={4}>
        <boxGeometry args={[1, 1, 1]} />
      </mesh>
      <mesh geometry={boxWireGeo} material={wireMat} scale={[sx, sy, sz]} renderOrder={5} />
      <lineSegments geometry={boxEdgeGeo} scale={[sx, sy, sz]} renderOrder={6}>
        <lineBasicMaterial color={OBJECT_PALETTE.edge} transparent opacity={0.95} toneMapped={false} />
      </lineSegments>
      <Html position={[0, sy * 0.5 + 0.14, 0]} center zIndexRange={[5, 0]}>
        <div className="pinlabel obj">
          {state.label.toUpperCase()}
          {state.heldBySubjectId ? ' · held' : ''}
        </div>
      </Html>
    </group>
  );
}

function UnobservedObjectPin({ state }: { state: TrackedObjectState }) {
  if (state.observed || !state.pin) return null;
  const [px, py, pz] = state.pin.pos;
  return (
    <group position={[px, py, pz]}>
      <mesh position={[0, 0.35, 0]} rotation={[0, Math.PI / 4, 0]}>
        <octahedronGeometry args={[0.09]} />
        <meshBasicMaterial color={OBJECT_PALETTE.outline} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.014, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.12, 0.16, 24]} />
        <meshBasicMaterial color={OBJECT_PALETTE.outline} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <Html position={[0, 0.55, 0]} center zIndexRange={[5, 0]}>
        <div className="pinlabel obj">
          {state.label.toUpperCase()}: UNOBSERVED
          <br />
          <span>last seen by {state.pin.camId}</span>
        </div>
      </Html>
    </group>
  );
}

/** Open-vocabulary tracked objects (CON-FORENSICS + CON-RECON3D). Drawn as 3D segmented clusters/hulls or wireframe boxes. */
export function TrackedObjectsLayer() {
  const model = useApp((s) => s.model);
  const showStaticObjects = useApp((s) => s.showStaticObjects);
  const tBucket = useApp((s) => Math.round(s.time * 20));

  const items = useMemo(() => {
    if (!model || model.runError || !model.trackedObjects().length) return [];
    try {
      return model.objectsAt(tBucket * 50);
    } catch {
      return [];
    }
  }, [model, tBucket]);

  const visible = useMemo(
    () => items.filter((o) => !o.staticInScan || showStaticObjects),
    [items, showStaticObjects],
  );

  if (!visible.length) return null;
  return (
    <>
      {visible.map((o) =>
        o.observed ? <ObservedObjectMesh key={o.id} state={o} /> : <UnobservedObjectPin key={o.id} state={o} />,
      )}
    </>
  );
}
