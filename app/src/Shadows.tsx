import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { reducedMotion, useApp } from './store';
import type { EngineModel, Surface } from './engineBridge';

interface Item { s: Surface; tex: THREE.DataTexture; mat: THREE.MeshBasicMaterial; mesh: THREE.Mesh }

function quad(s: Surface): THREE.BufferGeometry {
  const o = s.origin.map((v, k) => v + s.normal[k] * s.drawLift);
  const p = (a: number, b: number) => [0, 1, 2].map((k) => o[k] + s.u[k] * a + s.v[k] * b);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...p(0, 0), ...p(1, 0), ...p(1, 1), ...p(0, 1)], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  // Align triangle winding with s.normal so FrontSide culls near outer walls when orbiting outside the room.
  const cx = s.u[1] * s.v[2] - s.u[2] * s.v[1];
  const cy = s.u[2] * s.v[0] - s.u[0] * s.v[2];
  const cz = s.u[0] * s.v[1] - s.u[1] * s.v[0];
  const dot = cx * s.normal[0] + cy * s.normal[1] + cz * s.normal[2];
  g.setIndex(dot >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
  return g;
}

/**
 * Surfaces no camera sees, drawn from the engine (pointStatePrepared per cell), not from the points.
 * Slate fill, crimson edge and a hatch, so it does not rely on colour alone. Rebuilt when a camera moves
 * or a moving occluder (the wardrobe door) changes pose. In the locked CCTV view it is off; the peel fades it in.
 */
export function Shadows() {
  const model = useApp((s) => s.model);
  const group = useRef<THREE.Group>(null);
  const items = useRef<Item[]>([]);
  const last = useRef({ model: null as EngineModel | null, sig: '', at: 0 });
  const alpha = useRef(0);

  useEffect(() => {
    const g = group.current;
    if (!g || !model) return;
    items.current = model.surfaces.map((s) => {
      const tex = new THREE.DataTexture(new Uint8Array(s.nu * s.nv * 4), s.nu, s.nv, THREE.RGBAFormat);
      tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.colorSpace = THREE.SRGBColorSpace;
      const side = s.id.startsWith('wall-') ? THREE.FrontSide : THREE.DoubleSide;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side, polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false });
      const mesh = new THREE.Mesh(quad(s), mat);
      mesh.renderOrder = 2;
      g.add(mesh);
      return { s, tex, mat, mesh };
    });
    last.current = { model: null, sig: '', at: 0 };   // force a rebuild
    return () => {
      items.current.forEach((i) => { g.remove(i.mesh); i.mesh.geometry.dispose(); i.mat.dispose(); i.tex.dispose(); });
      items.current = [];
    };
  }, [model]);

  useFrame((_, dt) => {
    if (!model || !items.current.length) return;
    const app = useApp.getState();
    const tMs = Math.round(app.time * 1000);
    const sig = model.doorSignature(tMs);
    const now = performance.now();
    if ((last.current.model !== model || last.current.sig !== sig) && now - last.current.at > 80) {
      const proxyMs = tMs;
      for (const it of items.current) {
        const sh = model.shadow(it.s, proxyMs);
        (it.tex.image.data as unknown as Uint8Array).set(sh.data);
        it.tex.needsUpdate = true;
      }
      last.current = { model, sig, at: now };
    }
    const target = app.view === 'cctv' && !app.peeled ? 0 : 1;
    alpha.current = reducedMotion() ? target : alpha.current + Math.max(-dt / 0.3, Math.min(dt / 0.35, target - alpha.current));
    for (const it of items.current) { it.mat.opacity = alpha.current; it.mesh.visible = alpha.current > 0.01; }
  });

  return <group ref={group} />;
}
