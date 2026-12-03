import { useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { reducedMotion, useApp, type ViewKind } from './store';

interface Pose { pos: THREE.Vector3; quat: THREE.Quaternion; fov: number; }
interface Tween { from: Pose; t0: number; dur: number; ease: (u: number) => number; }

const easeOutCubic = (u: number) => 1 - Math.pow(1 - u, 3);
const easeInOutCubic = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

const PEEL_DEG = 20, PEEL_MS = 350, RETURN_MS = 300, GLIDE_MS = 1500;
const ORBIT_CENTER = new THREE.Vector3(1.33, 0.8, 1.58);
const ORBIT_FOV = 45, POV_FOV = 70;

const rig = {
  mode: 'cctv' as ViewKind,
  tween: null as Tween | null,
  orbit: { az: 0.5, el: 0.6, dist: 8, target: ORBIT_CENTER.clone() },
  pov: { pos: new THREE.Vector3(1.5, 1.6, 0.5), yaw: Math.PI, pitch: -0.05 },
  keys: new Set<string>(),
};

function cctvPose(): Pose {
  const s = useApp.getState();
  // M5: after a failed planner edit the locked CCTV view keeps the last camera pose the engine accepted.
  const c = (s.validCams.length ? s.validCams : s.cams)[s.camIdx];
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(THREE.MathUtils.degToRad(c.pitchDeg), THREE.MathUtils.degToRad(c.yawDeg), THREE.MathUtils.degToRad(c.rollDeg), 'YXZ'));
  return { pos: new THREE.Vector3(...c.position), quat: q, fov: c.fovDeg };
}
function orbitPose(): Pose {
  const { az, el, dist, target } = rig.orbit;
  const pos = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(dist).add(target);
  const m = new THREE.Matrix4().lookAt(pos, target, new THREE.Vector3(0, 1, 0));
  return { pos, quat: new THREE.Quaternion().setFromRotationMatrix(m), fov: ORBIT_FOV };
}
function povPose(): Pose {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rig.pov.pitch, rig.pov.yaw, 0, 'YXZ'));
  return { pos: rig.pov.pos.clone(), quat: q, fov: POV_FOV };
}
const poseFor = (m: ViewKind) => (m === 'cctv' ? cctvPose() : m === 'pov' ? povPose() : orbitPose());

function snapshot(cam: THREE.PerspectiveCamera): Pose {
  return { pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov };
}
function startTween(cam: THREE.PerspectiveCamera, dur: number, ease: (u: number) => number) {
  rig.tween = dur <= 0 || reducedMotion() ? null : { from: snapshot(cam), t0: performance.now(), dur, ease };
}

/** Public actions used by the UI. They need the camera, so Rig registers them here. */
export const actions = {
  goto: (_v: ViewKind, _camIdx?: number) => {},
  peel: () => {},
  returnToCctv: () => {},
};

/** Test hook for screenshots: reports the rig state. */
(window as unknown as { __rig: unknown }).__rig = rig;

export function Rig() {
  const { camera, gl } = useThree();
  const cam = camera as THREE.PerspectiveCamera;

  useEffect(() => {
    const st = useApp.getState;
    (window as unknown as { __cam: unknown }).__cam = cam;   // test hook: screen position of planner markers
    actions.goto = (v, camIdx) => {
      const s = st();
      if (document.pointerLockElement) document.exitPointerLock();
      const wasPeeled = s.peeled;
      if (wasPeeled) s.set({ peeled: false });
      if (camIdx !== undefined) s.set({ camIdx });
      if (v === rig.mode && camIdx === undefined && !wasPeeled) return;
      startTween(cam, GLIDE_MS, easeInOutCubic);
      rig.mode = v;
      s.set({ view: v });
    };
    actions.peel = () => {
      const s = st();
      if (rig.mode !== 'cctv' || s.peeled || rig.tween) return;
      // Orbit around the point the CCTV camera looks at, 20 deg to the side. Starts exactly at the CCTV pose.
      const p = cctvPose();
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(p.quat);
      const d = Math.max(1, (p.pos.y - 0.8) / Math.max(0.05, -f.y));
      const target = p.pos.clone().addScaledVector(f, d);
      const off = p.pos.clone().sub(target);
      rig.orbit = { az: Math.atan2(off.x, off.z) + THREE.MathUtils.degToRad(PEEL_DEG), el: Math.asin(off.y / d), dist: d, target };
      cam.position.copy(p.pos); cam.quaternion.copy(p.quat); cam.fov = p.fov; cam.updateProjectionMatrix();
      startTween(cam, PEEL_MS, easeOutCubic);
      rig.mode = 'orbit';
      s.set({ peeled: true, view: 'cctv', resumeAfterPeel: s.playing, playing: false });
    };
    actions.returnToCctv = () => {
      const s = st();
      if (!s.peeled) return;
      startTween(cam, RETURN_MS, easeOutCubic);
      rig.mode = 'cctv';
      s.set({ peeled: false, view: 'cctv', playing: s.resumeAfterPeel });
    };
    // initial pose, no glide
    const p = cctvPose();
    cam.position.copy(p.pos); cam.quaternion.copy(p.quat); cam.fov = p.fov; cam.updateProjectionMatrix();

    const el = gl.domElement;
    const onCtx = (e: Event) => { e.preventDefault(); if (st().view === 'cctv') actions.peel(); };
    let drag = false;
    const down = (e: PointerEvent) => { if (e.button === 0 && rig.mode === 'orbit') { drag = true; el.setPointerCapture(e.pointerId); } };
    const up = () => { drag = false; };
    const move = (e: PointerEvent) => {
      if (rig.mode === 'orbit' && drag && !rig.tween && !st().dragging) {
        rig.orbit.az -= e.movementX * 0.006;
        rig.orbit.el = THREE.MathUtils.clamp(rig.orbit.el + e.movementY * 0.006, 0.05, 1.45);
      } else if (rig.mode === 'pov' && document.pointerLockElement === el && !rig.tween) {
        rig.pov.yaw -= e.movementX * 0.002;
        rig.pov.pitch = THREE.MathUtils.clamp(rig.pov.pitch - e.movementY * 0.002, -1.4, 1.4);
      }
    };
    const wheel = (e: WheelEvent) => {
      if (rig.mode === 'orbit') { e.preventDefault(); rig.orbit.dist = THREE.MathUtils.clamp(rig.orbit.dist * Math.exp(e.deltaY * 0.001), 1.5, 14); }
    };
    const click = () => { if (rig.mode === 'pov' && !rig.tween) el.requestPointerLock?.(); };
    const kd = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'Escape') { actions.returnToCctv(); return; }
      if (e.key === '1') actions.goto('cctv'); else if (e.key === '2') actions.goto('pov'); else if (e.key === '3') actions.goto('orbit');
      rig.keys.add(e.code);
    };
    const ku = (e: KeyboardEvent) => rig.keys.delete(e.code);
    el.addEventListener('contextmenu', onCtx);
    el.addEventListener('pointerdown', down); el.addEventListener('pointerup', up); el.addEventListener('pointermove', move);
    el.addEventListener('wheel', wheel, { passive: false }); el.addEventListener('click', click);
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    return () => {
      el.removeEventListener('contextmenu', onCtx);
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointerup', up); el.removeEventListener('pointermove', move);
      el.removeEventListener('wheel', wheel); el.removeEventListener('click', click);
      window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku);
    };
  }, [cam, gl]);

  useFrame((_, dt) => {
    const s = useApp.getState();
    // master clock
    if (s.playing) {
      let t = s.time + dt;
      if (t > s.duration) t = 0;
      s.set({ time: t });
    }
    // POV walking (WASD), clamped inside the room
    if (rig.mode === 'pov' && !rig.tween) {
      const k = rig.keys, v = (k.has('ShiftLeft') ? 2.4 : 1.2) * dt;
      const fx = -Math.sin(rig.pov.yaw), fz = -Math.cos(rig.pov.yaw);
      const dx = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0), dz = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
      rig.pov.pos.x += (fx * dx - fz * dz) * v;
      rig.pov.pos.z += (fz * dx + fx * dz) * v;
      const [w, , d] = s.shell!.shell.size;
      rig.pov.pos.x = THREE.MathUtils.clamp(rig.pov.pos.x, 0.2, w - 0.2);
      rig.pov.pos.z = THREE.MathUtils.clamp(rig.pov.pos.z, 0.2, d - 0.2);
    }
    const target = poseFor(rig.mode);
    const tw = rig.tween;
    if (tw) {
      const u = Math.min(1, (performance.now() - tw.t0) / tw.dur), e = tw.ease(u);
      cam.position.lerpVectors(tw.from.pos, target.pos, e);
      cam.quaternion.slerpQuaternions(tw.from.quat, target.quat, e);
      cam.fov = tw.from.fov + (target.fov - tw.from.fov) * e;
      if (u >= 1) rig.tween = null;
    } else {
      cam.position.copy(target.pos); cam.quaternion.copy(target.quat); cam.fov = target.fov;
    }
    cam.updateProjectionMatrix();
  });
  return null;
}
