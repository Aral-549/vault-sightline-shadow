import { useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { reducedMotion, useApp, type ViewKind } from './store';
import { demoAssumption } from './visibility';

interface Pose { pos: THREE.Vector3; quat: THREE.Quaternion; fov: number; }
interface Tween { from: Pose; t0: number; dur: number; ease: (u: number) => number; }

const easeOutCubic = (u: number) => 1 - Math.pow(1 - u, 3);
const easeInOutCubic = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

const PEEL_DEG = 20, PEEL_MS = 350, RETURN_MS = 300, GLIDE_MS = 1500;
const ORBIT_CENTER = new THREE.Vector3(1.33, 0.8, 1.58);
const ORBIT_FOV = 45, POV_FOV = 65, FREE_FOV = 68;

const rig = {
  mode: 'cctv' as ViewKind,
  tween: null as Tween | null,
  orbit: { az: 0.5, el: 0.6, dist: 8, target: ORBIT_CENTER.clone() },
  free: { pos: new THREE.Vector3(1.5, 1.65, 1.5), yaw: 0, pitch: -0.08, speed: 1.8 },
  lastPov: { pos: new THREE.Vector3(1.42, 1.6, 1.35), yaw: Math.PI, pitch: -0.1 },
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
function freePose(): Pose {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rig.free.pitch, rig.free.yaw, 0, 'YXZ'));
  return { pos: rig.free.pos.clone(), quat: q, fov: FREE_FOV };
}
function povPose(): Pose {
  const s = useApp.getState();
  if (s.povActor === 'dummy' && s.dummyEnabled) {
    const pos = new THREE.Vector3(s.dummyPos[0], s.dummyPos[1] + 1.6, s.dummyPos[2]);
    const yaw = THREE.MathUtils.degToRad(s.dummyYawDeg);
    const pitch = THREE.MathUtils.degToRad(s.dummyPitchDeg);
    rig.lastPov = { pos: pos.clone(), yaw, pitch };
    return { pos, quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')), fov: POV_FOV };
  }
  const demo = demoAssumption() !== null;
  const p = s.model?.subjectPoseAt(s.povActor, s.time);
  if (p && (demo || (p.observed && p.headSeen))) {
    const pos = new THREE.Vector3(p.floorPos[0], p.floorPos[1] + 1.6, p.floorPos[2]);
    const yaw = THREE.MathUtils.degToRad(p.headYawDeg);
    const pitch = THREE.MathUtils.degToRad(p.headPitchDeg);
    rig.lastPov = { pos: pos.clone(), yaw, pitch };
    return { pos, quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')), fov: POV_FOV };
  }
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rig.lastPov.pitch, rig.lastPov.yaw, 0, 'YXZ'));
  return { pos: rig.lastPov.pos.clone(), quat: q, fov: POV_FOV };
}
const poseFor = (m: ViewKind) => (m === 'cctv' ? cctvPose() : m === 'free' ? freePose() : m === 'pov' ? povPose() : orbitPose());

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
  const sceneId = useApp((s) => s.sceneId);
  const shellSize = useApp((s) => s.shell?.shell.size);

  useEffect(() => {
    rig.mode = 'cctv';
    rig.tween = null;
    if (shellSize) {
      rig.lastPov = { pos: new THREE.Vector3(shellSize[0] / 2, 1.6, shellSize[2] / 2), yaw: Math.PI, pitch: -0.1 };
      rig.free.pos.set(shellSize[0] / 2, Math.min(1.65, shellSize[1] * 0.65), shellSize[2] / 2);
      rig.free.yaw = 0;
      rig.free.pitch = -0.08;
    }
  }, [sceneId, shellSize]);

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
      if (v === 'free' && rig.mode !== 'free') {
        const e = new THREE.Euler().setFromQuaternion(cam.quaternion, 'YXZ');
        rig.free.pos.copy(cam.position);
        rig.free.yaw = e.y;
        rig.free.pitch = THREE.MathUtils.clamp(e.x, -1.45, 1.45);
      }
      startTween(cam, GLIDE_MS, easeInOutCubic);
      if (v === 'orbit' && (rig.mode !== 'orbit' || wasPeeled)) {
        const [w, h, d] = s.shell?.shell.size ?? [2.67, 2.7, 3.17];
        rig.orbit = {
          az: 0.6,
          el: 0.55,
          dist: Math.max(4.8, Math.hypot(w, d) * 1.25),
          target: new THREE.Vector3(w / 2, h * 0.3, d / 2),
        };
      }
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
      s.set({ peeled: true, scanAnalysis: true, view: 'cctv', resumeAfterPeel: s.playing, playing: false });
    };
    actions.returnToCctv = () => {
      const s = st();
      if (!s.peeled) {
        if (s.scanAnalysis) s.set({ scanAnalysis: false });
        return;
      }
      startTween(cam, RETURN_MS, easeOutCubic);
      rig.mode = 'cctv';
      s.set({ peeled: false, scanAnalysis: false, view: 'cctv', playing: s.resumeAfterPeel });
    };
    // initial pose, no glide
    const p = cctvPose();
    cam.position.copy(p.pos); cam.quaternion.copy(p.quat); cam.fov = p.fov; cam.updateProjectionMatrix();

    const el = gl.domElement;
    const onCtx = (e: Event) => {
      e.preventDefault();
      const s = st();
      if (s.view === 'cctv' && !s.peeled) {
        actions.peel();
      } else {
        s.set({ scanAnalysis: !s.scanAnalysis });
      }
    };
    let drag = false;
    const down = (e: PointerEvent) => {
      if (e.button === 0 && (rig.mode === 'orbit' || rig.mode === 'free' || (rig.mode === 'pov' && st().povActor === 'dummy'))) {
        drag = true;
        el.setPointerCapture(e.pointerId);
      }
    };
    const up = () => { drag = false; };
    const move = (e: PointerEvent) => {
      const s = st();
      if (rig.mode === 'orbit' && drag && !rig.tween && !s.dragging) {
        rig.orbit.az -= e.movementX * 0.006;
        rig.orbit.el = THREE.MathUtils.clamp(rig.orbit.el + e.movementY * 0.006, 0.05, 1.45);
      } else if (rig.mode === 'free' && (document.pointerLockElement === el || drag) && !rig.tween) {
        rig.free.yaw -= e.movementX * 0.0022;
        rig.free.pitch = THREE.MathUtils.clamp(rig.free.pitch - e.movementY * 0.0022, -1.48, 1.48);
      } else if (rig.mode === 'pov' && s.povActor === 'dummy' && (document.pointerLockElement === el || drag) && !rig.tween) {
        const yaw = s.dummyYawDeg - THREE.MathUtils.radToDeg(e.movementX * 0.0022);
        const pitch = THREE.MathUtils.clamp(s.dummyPitchDeg - THREE.MathUtils.radToDeg(e.movementY * 0.0022), -80, 80);
        s.set({ dummyYawDeg: yaw, dummyPitchDeg: pitch });
      }
    };
    const wheel = (e: WheelEvent) => {
      if (rig.mode === 'orbit') { e.preventDefault(); rig.orbit.dist = THREE.MathUtils.clamp(rig.orbit.dist * Math.exp(e.deltaY * 0.001), 1.5, 30); }
      else if (rig.mode === 'free') { e.preventDefault(); rig.free.speed = THREE.MathUtils.clamp(rig.free.speed * Math.exp(-e.deltaY * 0.0008), 0.5, 6.0); }
    };
    const click = () => { if ((rig.mode === 'free' || (rig.mode === 'pov' && st().povActor === 'dummy')) && !rig.tween) el.requestPointerLock?.(); };
    const kd = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT') return;
      if (e.key === 'Escape') { actions.returnToCctv(); return; }
      if (e.key === '1') actions.goto('cctv');
      else if (e.key === '2') actions.goto('free');
      else if (e.key === '3') actions.goto('pov');
      else if (e.key === '4') actions.goto('orbit');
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
    // Game-like Free spectator fly camera
    if (rig.mode === 'free' && !rig.tween) {
      const k = rig.keys;
      const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
      const strafe = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
      const vert = (k.has('Space') || k.has('KeyE') ? 1 : 0) - (k.has('KeyC') || k.has('KeyQ') ? 1 : 0);
      if (fwd !== 0 || strafe !== 0 || vert !== 0) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rig.free.pitch, rig.free.yaw, 0, 'YXZ'));
        const vFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
        const vRight = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
        const step = new THREE.Vector3()
          .addScaledVector(vFwd, fwd)
          .addScaledVector(vRight, strafe);
        step.y += vert;
        if (step.lengthSq() > 0) {
          step.normalize();
          const boost = k.has('ShiftLeft') || k.has('ShiftRight') ? 2.2 : 1.0;
          rig.free.pos.addScaledVector(step, rig.free.speed * boost * Math.min(dt, 0.1));
        }
      }
    }

    // Probe Dummy walking (only active when dummyEnabled is toggled on)
    const canWalkDummy =
      s.dummyEnabled && ((rig.mode === 'pov' && !rig.tween && s.povActor === 'dummy') || (rig.mode === 'orbit'));
    if (canWalkDummy && s.model) {
      const k = rig.keys;
      const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
      const strafe = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
      if (fwd !== 0 || strafe !== 0) {
        const speed = k.has('ShiftLeft') || k.has('ShiftRight') ? 2.4 : 1.25;
        const len = Math.hypot(fwd, strafe);
        const nf = fwd / len, ns = strafe / len;
        const baseYaw = rig.mode === 'pov' ? THREE.MathUtils.degToRad(s.dummyYawDeg) : rig.orbit.az;
        const fx = -Math.sin(baseYaw), fz = -Math.cos(baseYaw);
        const rx = Math.cos(baseYaw), rz = -Math.sin(baseYaw);
        const dx = (fx * nf + rx * ns) * speed * Math.min(dt, 0.1);
        const dz = (fz * nf + rz * ns) * speed * Math.min(dt, 0.1);
        try {
          const step = s.model.stepDummy(s.dummyPos, [dx, dz], Math.round(s.time * 1000));
          const movedDist = Math.hypot(step.pos[0] - s.dummyPos[0], step.pos[2] - s.dummyPos[2]);
          const nextSpeed = Math.min(speed, movedDist / Math.max(0.001, Math.min(dt, 0.1)));
          const patch: Partial<typeof s> = {
            dummyPos: step.pos,
            dummyBlocker: step.blockerId,
            dummySpeed: nextSpeed,
          };
          if (rig.mode === 'orbit' && movedDist > 1e-4) {
            patch.dummyYawDeg = THREE.MathUtils.radToDeg(Math.atan2(-(step.pos[0] - s.dummyPos[0]), -(step.pos[2] - s.dummyPos[2])));
          }
          s.set(patch);
        } catch {
          // keep last valid dummy pose if engine error is active
        }
      } else if (s.dummySpeed > 0.01) {
        s.set({ dummySpeed: 0, dummyBlocker: null });
      }
    } else if (s.dummySpeed > 0.01) {
      s.set({ dummySpeed: 0 });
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
