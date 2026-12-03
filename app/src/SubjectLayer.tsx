import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Html } from '@react-three/drei';
import { useApp } from './store';
import { demoAssumption } from './visibility';
import type { EngineModel, FrameInfo } from './engineBridge';

type V3 = [number, number, number];
interface Frame { t: number; floorPos: V3; headingDeg?: number; headYawDeg?: number; headPitchDeg?: number; handsWorld?: (V3 | null)[] | null }
interface Subject { id: string; label: string; color?: string; frames: Frame[] }

const MODEL = './models/Xbot.glb';
const HEIGHT = 1.75;           // metres; the model is scaled to this
const WALK_SPEED = 1.3;        // m/s the walk clip covers at timeScale 1 (shortcut: tuned by eye, measure from the clip to upgrade)
const RUN_SPEED = 3.3;
const FADE = 0.25;             // s, crossfade between idle / walk / run
const IK_FADE = 0.3;           // s, hand IK blend in / out
const GREYS = ['#8b97a6', '#b4bcc6'];

const D2R = Math.PI / 180;
// Height cuts in world space (floor y = 0, the mannequin is 1.75 m): head above 1.5 m, torso between 0.95 and 1.5 m.
const HEAD_PLANE = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.5);
const BODY_PLANE = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.95);
const TORSO_LO = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0.95);
const TORSO_HI = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.5);
const smooth = (a: number, b: number, x: number) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const damp = (cur: number, tgt: number, k: number, dt: number) => cur + (tgt - cur) * (1 - Math.exp(-k * dt));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const toward = (cur: number, tgt: number, rate: number, dt: number) => cur + Math.max(-rate * dt, Math.min(rate * dt, tgt - cur));

// ---- smoothing of the 10 Hz scenario points: Catmull-Rom (uniform), angles unwrapped first -------------------------
interface Track { t: number[]; pos: V3[]; hd: number[]; hy: number[]; hp: number[]; hands: (V3 | null)[][]; ok: boolean[]; okHead: boolean[]; okHand: boolean[][] }

function unwrap(a: number[]) { for (let i = 1; i < a.length; i++) a[i] = a[i - 1] + wrap(a[i] - a[i - 1]); return a; }
function buildTrack(frames: Frame[], info: FrameInfo[] = []): Track {
  const by = new Map(info.map((f) => [f.tMs, f]));
  const at = (f: Frame) => by.get(Math.round(f.t * 1000));
  const hd = unwrap(frames.map((f) => (f.headingDeg ?? 0) * D2R));
  const hy = unwrap(frames.map((f, i) => (f.headYawDeg ?? f.headingDeg ?? 0) * D2R + 0 * i));
  return {
    t: frames.map((f) => f.t), pos: frames.map((f) => f.floorPos), hd, hy,
    hp: frames.map((f) => (f.headPitchDeg ?? 0) * D2R),
    hands: frames.map((f) => [f.handsWorld?.[0] ?? null, f.handsWorld?.[1] ?? null]),
    // M3b: only samples the engine says were observed may shape a drawn interval. Missing info counts as not observed.
    ok: frames.map((f) => !!at(f)?.observed),
    okHead: frames.map((f) => !!at(f)?.head),
    okHand: frames.map((f) => [!!at(f)?.handsSeen[0], !!at(f)?.handsSeen[1]]),
  };
}
const cr = (p0: number, p1: number, p2: number, p3: number, u: number) =>
  0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);

function sample(tr: Track, t: number) {
  const n = tr.t.length;
  if (!n || t < tr.t[0] || t > tr.t[n - 1]) return null;
  let i = 1;
  while (i < n - 1 && tr.t[i] < t) i++;
  const i1 = Math.max(0, i - 1), i2 = Math.min(n - 1, i);
  // Catmull-Rom control points: an end point that was not observed is replaced by the nearer inner point (the end sample is repeated).
  const ends = (ok: boolean[]) => [ok[Math.max(0, i1 - 1)] ? Math.max(0, i1 - 1) : i1, ok[Math.min(n - 1, i2 + 1)] ? Math.min(n - 1, i2 + 1) : i2];
  const [i0, i3] = ends(tr.ok);
  const [h0, h3] = ends(tr.okHead);
  const u = tr.t[i2] === tr.t[i1] ? 0 : Math.min(1, Math.max(0, (t - tr.t[i1]) / (tr.t[i2] - tr.t[i1])));
  const s = (a: number[], j0 = i0, j3 = i3) => cr(a[j0], a[i1], a[i2], a[j3], u);
  const pos = [0, 1, 2].map((k) => cr(tr.pos[i0][k], tr.pos[i1][k], tr.pos[i2][k], tr.pos[i3][k], u)) as V3;
  const hands = [0, 1].map((h) => {
    const [a0, a3] = ends(tr.okHand.map((x) => x[h]));
    const q = [a0, i1, i2, a3].map((j) => tr.hands[j][h]);
    if (q[1] && q[2]) {
      if (q[0] && q[3]) return [0, 1, 2].map((k) => cr(q[0]![k], q[1]![k], q[2]![k], q[3]![k], u)) as V3;
      return [0, 1, 2].map((k) => q[1]![k] + (q[2]![k] - q[1]![k]) * u) as V3;
    }
    return null;
  });
  return { pos, heading: s(tr.hd), headYaw: s(tr.hy, h0, h3), headPitch: s(tr.hp, h0, h3), hands };
}

/** CCD on a two-bone chain (listed child first), world space. Moves `effector` toward `target`. */
function ccd(chain: THREE.Bone[], effector: THREE.Bone, target: THREE.Vector3, iters = 4) {
  const ep = new THREE.Vector3(), bp = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const q = new THREE.Quaternion(), pq = new THREE.Quaternion(), bq = new THREE.Quaternion();
  for (let n = 0; n < iters; n++) {
    for (const bone of chain) {
      bone.updateWorldMatrix(true, true);
      effector.getWorldPosition(ep); bone.getWorldPosition(bp);
      a.subVectors(ep, bp).normalize(); b.subVectors(target, bp).normalize();
      q.setFromUnitVectors(a, b);
      bone.getWorldQuaternion(bq);
      bone.parent!.getWorldQuaternion(pq);
      bone.quaternion.copy(pq.invert().multiply(q).multiply(bq));
    }
  }
  chain[chain.length - 1].updateWorldMatrix(true, true);
}

function Dummy({ subject, track, index, eng, demo }: { subject: Subject; track: Track; index: number; eng: EngineModel; demo: boolean }) {
  const gltf = useGLTF(MODEL, false);
  const root = useRef<THREE.Group>(null);
  const leanRef = useRef<THREE.Group>(null);
  const { model, mixer, actions, bones, mat } = useMemo(() => {
    const m = cloneSkinned(gltf.scene) as THREE.Group;
    const grey = new THREE.MeshStandardMaterial({ color: GREYS[index % GREYS.length], roughness: 0.85, metalness: 0 });
    m.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).material = grey; o.frustumCulled = false; } });
    // Scale from the skeleton (Box3 of a skinned mesh ignores the bone scale): head joint sits at about 93% of body height.
    m.updateMatrixWorld(true);
    const wy = (n: string) => new THREE.Vector3().setFromMatrixPosition(m.getObjectByName('mixamorig' + n)!.matrixWorld).y;
    m.scale.setScalar((HEIGHT * 0.93) / Math.max(1e-4, wy('Head') - wy('LeftToeBase')));
    m.rotation.y = Math.PI;                 // the model faces +Z; the app's yaw 0 faces -Z
    const mix = new THREE.AnimationMixer(m);
    const act: Record<string, THREE.AnimationAction> = {};
    for (const n of ['idle', 'walk', 'run']) {
      const clip = gltf.animations.find((c) => c.name === n);
      if (clip) { act[n] = mix.clipAction(clip); act[n].play(); act[n].setEffectiveWeight(n === 'idle' ? 1 : 0); }
    }
    // GLTFLoader strips the colon from node names: "mixamorig:Head" becomes "mixamorigHead"
    const get = (n: string) => m.getObjectByName('mixamorig' + n) as THREE.Bone;
    const bn = {
      lArm: get('LeftArm'), lFore: get('LeftForeArm'), lHand: get('LeftHand'),
      rArm: get('RightArm'), rFore: get('RightForeArm'), rHand: get('RightHand'),
      lUp: get('LeftUpLeg'), lLeg: get('LeftLeg'), lFoot: get('LeftFoot'),
      rUp: get('RightUpLeg'), rLeg: get('RightLeg'), rFoot: get('RightFoot'),
      head: get('Head'), spine: get('Spine1'),
    };
    return { model: m, mixer: mix, actions: act, bones: bn, mat: grey };
  }, [gltf, index]);

  const st = useRef({
    yaw: 0, yawRate: 0, hy: 0, hp: 0, hl: 0, w: [0, 0], idle: 1, walk: 0, run: 0, speed: 0, lean: 0, drop: 0,
    init: false, lastT: 0, cut: 0, ankleRest: -1, tgt: [new THREE.Vector3(), new THREE.Vector3()], foot: new THREE.Vector3(),
  });
  const tmp = useMemo(() => ({ q: new THREE.Quaternion(), pq: new THREE.Quaternion(), v: new THREE.Vector3(), y: new THREE.Vector3(0, 1, 0), r: new THREE.Vector3() }), []);

  useFrame((_, dt) => {
    const g = root.current, leanG = leanRef.current;
    if (!g || !leanG) return;
    const app = useApp.getState();
    const s = st.current;
    // Honesty: the body exists only while the engine says the subject is observed. Otherwise nothing is animated.
    const es = demo ? ({ kind: 'seen', head: true, torso: true, handsSeen: [true, true] } as const) : eng.subjectState(subject.id, app.time);
    const f = es.kind === 'seen' ? sample(track, app.time) : null;
    if (!f || es.kind !== 'seen') { g.visible = false; s.init = false; return; }
    const handsSeen = es.handsSeen;
    // fix 3: head, torso and each hand are drawn only when the engine frame says that part was seen.
    // Head and torso are cut away by a height clip on the grey material (shortcut: a torso cut also clips an arm that is in that height band).
    const cut = (es.head ? 0 : 1) + (es.torso ? 0 : 2);
    if (cut !== s.cut) {
      s.cut = cut;
      const m = mat;
      m.clipIntersection = cut === 2;
      m.clippingPlanes = cut === 0 ? null : cut === 1 ? [HEAD_PLANE] : cut === 2 ? [TORSO_LO, TORSO_HI] : [BODY_PLANE];
      m.needsUpdate = true;
    }
    g.visible = true;
    (window as unknown as { __dummy: unknown }).__dummy = { pos: f.pos, drop: st.current.drop, ankleRest: st.current.ankleRest };
    dt = Math.min(dt, 0.1);
    // ground speed from the smoothed track
    const seenAt = (dt2: number) => demo || eng.subjectState(subject.id, app.time + dt2).kind === 'seen';
    const a0 = seenAt(-0.3) ? sample(track, app.time - 0.3) : null, a1 = seenAt(0.3) ? sample(track, app.time + 0.3) : null;
    const p0 = a0?.pos ?? f.pos, p1 = a1?.pos ?? f.pos;
    const speed = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) / Math.max(0.3, (a0 ? 0.3 : 0) + (a1 ? 0.3 : 0));   // an unobserved end is not used
    const jump = Math.abs(app.time - s.lastT) > 0.5; s.lastT = app.time;
    if (!s.init || jump) { s.yaw = f.heading; s.hy = f.headYaw; s.hp = f.headPitch; s.speed = speed; s.init = true; s.yawRate = 0; }
    s.speed = damp(s.speed, speed, 8, dt);
    // turn: damped toward heading; yaw rate drives lean and turn-in-place stepping
    const yawErr = wrap(f.heading - s.yaw);
    const newYaw = wrap(s.yaw + yawErr * (1 - Math.exp(-7 * dt)));
    s.yawRate = damp(s.yawRate, dt > 0 ? wrap(newYaw - s.yaw) / dt : 0, 10, dt);
    s.yaw = newYaw;
    s.hy = wrap(s.hy + wrap(f.headYaw - s.hy) * (1 - Math.exp(-9 * dt)));
    s.hp = damp(s.hp, f.headPitch, 9, dt);
    g.position.set(f.pos[0], f.pos[1], f.pos[2]);
    g.rotation.y = s.yaw;
    s.lean = damp(s.lean, THREE.MathUtils.clamp(s.yawRate * 0.05 * Math.min(s.speed, 2), -0.1, 0.1), 6, dt);
    leanG.rotation.z = s.lean;              // lean a few degrees into the turn

    // idle -> walk -> run, crossfaded over FADE seconds; walk plays at the ground speed so feet do not slide
    const moving = smooth(0.05, 0.3, s.speed);
    const turnInPlace = (1 - moving) * smooth(0.3, 1.2, Math.abs(yawErr) * 4) * 0.5;   // small stepping while turning on the spot
    const rT = smooth(1.8, 2.4, s.speed);
    const wT = Math.max(moving * (1 - rT), turnInPlace), iT = Math.max(0, 1 - wT - rT);
    const rate = 1 / FADE;
    s.walk = toward(s.walk, wT, rate, dt); s.run = toward(s.run, rT, rate, dt); s.idle = toward(s.idle, iT, rate, dt);
    const tot = Math.max(0.001, s.idle + s.walk + s.run);
    actions.idle?.setEffectiveWeight(s.idle / tot); actions.walk?.setEffectiveWeight(s.walk / tot); actions.run?.setEffectiveWeight(s.run / tot);
    actions.walk?.setEffectiveTimeScale(turnInPlace > moving * 0.5 ? 0.6 : THREE.MathUtils.clamp(s.speed / WALK_SPEED, 0.4, 1.8));
    actions.run?.setEffectiveTimeScale(THREE.MathUtils.clamp(s.speed / RUN_SPEED, 0.6, 1.6));
    mixer.update(app.playing || jump ? dt : 0);

    // breathing (idle only): tiny chest rotation
    const breathe = Math.sin(app.time * Math.PI * 2 * 0.27) * 0.012 * s.idle / tot;
    tmp.q.setFromAxisAngle(tmp.r.set(1, 0, 0), breathe);
    bones.spine.quaternion.multiply(tmp.q);
    model.updateMatrixWorld(true);

    // ground snap: the lowest ankle is held at its rest height, so feet neither float nor sink
    const ankleY = (b: THREE.Bone) => b.getWorldPosition(tmp.v).y - g.position.y;
    if (s.ankleRest < 0) {
      const sn = [actions.idle, actions.walk, actions.run].map((a) => a?.getEffectiveWeight() ?? 0);
      s.ankleRest = Math.min(ankleY(bones.lFoot), ankleY(bones.rFoot));
      void sn;
    }
    const low = Math.min(ankleY(bones.lFoot), ankleY(bones.rFoot)) + s.drop;   // undo last frame's shift
    s.drop = damp(s.drop, THREE.MathUtils.clamp(low - s.ankleRest, -0.08, 0.08), 20, dt);
    model.position.y = -s.drop;
    model.updateMatrixWorld(true);
    // plant: a foot that is nearly down is pinned to the floor with two-bone IK (keeps its animated x, z)
    for (const [up, leg, foot] of [[bones.lUp, bones.lLeg, bones.lFoot], [bones.rUp, bones.rLeg, bones.rFoot]]) {
      foot.getWorldPosition(s.foot);
      const h = s.foot.y - g.position.y;
      if (h < s.ankleRest + 0.025 && h > s.ankleRest - 0.12 && Math.abs(h - s.ankleRest) > 0.004) {
        s.foot.y = g.position.y + s.ankleRest;
        ccd([leg, up], foot, s.foot, 3);
      }
    }

    // arms: natural swing from the clip; IK toward the tracked hand only while a hand target is active
    const chains = [{ arm: bones.lArm, fore: bones.lFore, hand: bones.lHand }, { arm: bones.rArm, fore: bones.rFore, hand: bones.rHand }];
    // Hands no camera saw are not drawn (CON-OBS: head and torso seen, hands unseen = mannequin without hands) and no IK is driven.
    chains.forEach((c, k) => c.hand.scale.setScalar(handsSeen[k] ? 1 : 0.001));
    chains.forEach((c, k) => {
      const h = handsSeen[k] ? f.hands[k] : null;   // arm stays at rest (clip) with no reach while the hand is not seen
      const want = h ? Math.max(smooth(0.28, 0.45, Math.hypot(h[0] - f.pos[0], h[2] - f.pos[2])), smooth(1.0, 1.2, h[1])) > 0.5 ? 1 : 0 : 0;
      s.w[k] = toward(s.w[k], want, 1 / IK_FADE, dt);
      if (!h || s.w[k] < 0.005) return;
      const e = s.w[k] * s.w[k] * (3 - 2 * s.w[k]);
      const keep = [c.arm, c.fore].map((b) => b.quaternion.clone());
      s.tgt[k].set(h[0], h[1], h[2]);
      ccd([c.fore, c.arm], c.hand, s.tgt[k]);
      [c.arm, c.fore].forEach((b, i) => b.quaternion.slerpQuaternions(keep[i], b.quaternion.clone(), e));
      c.arm.updateWorldMatrix(true, true);
    });

    // head look-at, blended (never locked): follows headYaw / headPitch relative to the body within human limits
    const rel = THREE.MathUtils.clamp(wrap(s.hy - s.yaw), -1.1, 1.1);
    s.hl = damp(s.hl, 1, 3, dt);
    bones.head.getWorldQuaternion(tmp.q);
    tmp.r.set(Math.cos(s.yaw), 0, -Math.sin(s.yaw));
    const dq = new THREE.Quaternion().setFromAxisAngle(tmp.y, rel * 0.75 * s.hl)
      .multiply(new THREE.Quaternion().setFromAxisAngle(tmp.r, THREE.MathUtils.clamp(s.hp, -0.6, 0.5) * 0.6 * s.hl));
    bones.head.parent!.getWorldQuaternion(tmp.pq);
    bones.head.quaternion.copy(tmp.pq.invert().multiply(dq).multiply(tmp.q));
    bones.head.updateWorldMatrix(true, true);
  });

  useEffect(() => () => { mixer.stopAllAction(); }, [mixer]);
  void subject;
  return <group ref={root} visible={false}><group ref={leanRef}><primitive object={model} /></group></group>;
}


const DIAMOND = 0.14;

/** Red UNOBSERVED pin: a diamond plus a floor ring and a stem (shape, not colour alone). Position comes from the engine. */
function Pin({ id, label, model }: { id: string; label: string; model: EngineModel }) {
  const g = useRef<THREE.Group>(null);
  const [on, setOn] = useState(false);
  useFrame(() => {
    const st = model.subjectState(id, useApp.getState().time);
    const p = st.kind === 'unseen' ? st.pin : null;
    if (g.current && p) g.current.position.set(p[0], 0, p[2]);
    if (!!p !== on) setOn(!!p);
  });
  return (
    <group ref={g} visible={on}>
      {on && (
        <>
          <mesh position={[0, 1.0, 0]} rotation={[0, Math.PI / 4, 0]}><octahedronGeometry args={[DIAMOND]} /><meshBasicMaterial color="#C81E1E" toneMapped={false} /></mesh>
          <mesh position={[0, 0.5, 0]}><cylinderGeometry args={[0.008, 0.008, 1.0, 6]} /><meshBasicMaterial color="#C81E1E" toneMapped={false} /></mesh>
          <mesh position={[0, 0.012, 0]} rotation-x={-Math.PI / 2}><ringGeometry args={[0.16, 0.2, 32]} /><meshBasicMaterial color="#C81E1E" toneMapped={false} side={THREE.DoubleSide} /></mesh>
          <Html position={[0, 1.3, 0]} center zIndexRange={[5, 0]}><div className="pinlabel">{label}: UNOBSERVED<br /><span>last observed position</span></div></Html>
        </>
      )}
    </group>
  );
}

/** Small pin at the last observed hand position while a BLIND_SPOT_GAP is running (hands not drawn). */
function GapPins({ model }: { model: EngineModel }) {
  const events = useMemo(() => model.events().filter((e) => e.type === 'BLIND_SPOT_GAP' && e.worldPin), [model]);
  const t = useApp((s) => Math.floor(s.time * 20) / 20);
  const live = events.filter((e) => t * 1000 >= e.startMs && t * 1000 < e.endMs);
  return (
    <>
      {live.map((e) => (
        <group key={`${e.subjectId}-${e.startMs}`} position={e.worldPin as [number, number, number]}>
          <mesh rotation={[0, Math.PI / 4, 0]}><octahedronGeometry args={[0.07]} /><meshBasicMaterial color="#C81E1E" toneMapped={false} /></mesh>
          <Html center position={[0, 0.2, 0]} zIndexRange={[5, 0]}><div className="pinlabel">hands not observed<br /><span>last observed hand position</span></div></Html>
        </group>
      ))}
    </>
  );
}

/**
 * Subjects from the engine. A body is drawn only while `subjectState` is "seen". When it is not,
 * the body is hidden and a pin marks the last observed position (none if the subject was never observed).
 * With an engine error (for example SCALE_MISMATCH) nothing is drawn for the subjects.
 */
export function SubjectLayer() {
  const model = useApp((s) => s.model);
  const demo = demoAssumption() !== null;
  const subjects = (model?.scenario?.subjects ?? []) as unknown as Subject[];
  const tracks = useMemo(() => subjects.map((s) => buildTrack(s.frames, model?.frames.get(s.id) ?? [])), [subjects, model]);
  if (!model || !subjects.length || (model.runError && !demo)) return null;
  return (
    <>
      {subjects.map((s, i) => (
        <group key={s.id}>
          <Dummy subject={s} track={tracks[i]} index={i} eng={model} demo={demo} />
          {!demo && <Pin id={s.id} label={s.label ?? s.id} model={model} />}
        </group>
      ))}
      {!demo && <GapPins model={model} />}
    </>
  );
}
