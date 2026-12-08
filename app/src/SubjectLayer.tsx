import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Html } from '@react-three/drei';
import { DetroitMaterial, DetroitOutlineMaterial, SUBJECT_PALETTE, type DetroitMaterialOptions } from './DetroitMaterial';
import { ProjectiveFootageMaterial, useCameraFootageFeeds, type FootageFeed } from './FootageMaterial';
import { reducedMotion, useApp } from './store';
import { demoAssumption } from './visibility';
import type { EngineModel, FrameInfo, HumanObserver, HumanTarget } from './engineBridge';

type V3 = [number, number, number];
interface Frame { t: number; floorPos: V3; headingDeg?: number; headYawDeg?: number; headPitchDeg?: number; handsWorld?: (V3 | null)[] | null }
interface Subject { id: string; label: string; color?: string; motionClipFile?: string; frames: Frame[] }
interface MotionClipData {
  name: string;
  fps: number;
  times: number[];
  rootPositions: number[];
  tracks: { name: string; type: 'quaternion' | 'vector'; values: number[] }[];
}

const MODEL = './models/Xbot.glb';
const HEIGHT = 1.75;           // metres; the model is scaled to this
const WALK_SPEED = 1.3;        // m/s the walk clip covers at timeScale 1 (shortcut: tuned by eye, measure from the clip to upgrade)
const RUN_SPEED = 3.3;
const FADE = 0.25;             // s, crossfade between idle / walk / run
const IK_FADE = 0.3;           // s, hand IK blend in / out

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

function createDetroitCharacter(
  gltf: { scene: THREE.Group; animations: THREE.AnimationClip[] },
  opts: DetroitMaterialOptions,
) {
  const m = cloneSkinned(gltf.scene) as THREE.Group;
  const mat = new DetroitMaterial(opts);
  const footageMat = new ProjectiveFootageMaterial(opts.fillColor, opts.outlineColor);
  const outlineMat = new DetroitOutlineMaterial(opts);
  const surfMeshes: THREE.SkinnedMesh[] = [];
  const hullMeshes: THREE.SkinnedMesh[] = [];
  m.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      (o as THREE.Mesh).material = mat;
      o.renderOrder = 4;
      o.frustumCulled = false;
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) surfMeshes.push(o as THREE.SkinnedMesh);
    }
  });
  for (const sm of surfMeshes) {
    const hull = new THREE.SkinnedMesh(sm.geometry, outlineMat);
    hull.name = `${sm.name}_Outline`;
    hull.bind(sm.skeleton, sm.bindMatrix);
    hull.renderOrder = 5;
    hull.frustumCulled = false;
    sm.parent?.add(hull);
    hullMeshes.push(hull);
  }
  m.updateMatrixWorld(true);
  const wy = (n: string) => new THREE.Vector3().setFromMatrixPosition(m.getObjectByName('mixamorig' + n)!.matrixWorld).y;
  m.scale.setScalar((HEIGHT * 0.93) / Math.max(1e-4, wy('Head') - wy('LeftToeBase')));
  m.rotation.y = Math.PI;
  const mix = new THREE.AnimationMixer(m);
  const act: Record<string, THREE.AnimationAction> = {};
  for (const n of ['idle', 'walk', 'run']) {
    const clip = gltf.animations.find((c) => c.name === n);
    if (clip) { act[n] = mix.clipAction(clip); act[n].play(); act[n].setEffectiveWeight(n === 'idle' ? 1 : 0); }
  }
  const get = (n: string) => m.getObjectByName('mixamorig' + n) as THREE.Bone;
  const bn = {
    lArm: get('LeftArm'), lFore: get('LeftForeArm'), lHand: get('LeftHand'),
    rArm: get('RightArm'), rFore: get('RightForeArm'), rHand: get('RightHand'),
    lUp: get('LeftUpLeg'), lLeg: get('LeftLeg'), lFoot: get('LeftFoot'),
    rUp: get('RightUpLeg'), rLeg: get('RightLeg'), rFoot: get('RightFoot'),
    head: get('Head'), spine: get('Spine1'),
  };
  const headRest = bn.head.quaternion.clone();
  const spineRest = bn.spine.quaternion.clone();
  return { model: m, mixer: mix, actions: act, bones: bn, mat, footageMat, outlineMat, surfMeshes, hullMeshes, headRest, spineRest };
}

function sampleMotionRoot(clip: MotionClipData, t: number): V3 {
  const ts = clip.times;
  const rp = clip.rootPositions;
  if (!ts.length || rp.length < 3) return [0, 0, 0];
  if (t <= ts[0]) return [rp[0], rp[1], rp[2]];
  const last = ts.length - 1;
  if (t >= ts[last]) return [rp[last * 3], rp[last * 3 + 1], rp[last * 3 + 2]];
  let i = 1;
  while (i < ts.length - 1 && ts[i] < t) i++;
  const i0 = i - 1;
  const span = Math.max(1e-6, ts[i] - ts[i0]);
  const u = Math.min(1, Math.max(0, (t - ts[i0]) / span));
  return [
    rp[i0 * 3] + (rp[i * 3] - rp[i0 * 3]) * u,
    rp[i0 * 3 + 1] + (rp[i * 3 + 1] - rp[i0 * 3 + 1]) * u,
    rp[i0 * 3 + 2] + (rp[i * 3 + 2] - rp[i0 * 3 + 2]) * u,
  ];
}

function Dummy({ subject, track, index, eng, demo, feeds }: { subject: Subject; track: Track; index: number; eng: EngineModel; demo: boolean; feeds: FootageFeed[] }) {
  const gltf = useGLTF(MODEL, false);
  const { gl, size } = useThree();
  const sceneId = useApp((s) => s.sceneId);
  const root = useRef<THREE.Group>(null);
  const leanRef = useRef<THREE.Group>(null);
  const pal = SUBJECT_PALETTE[index % SUBJECT_PALETTE.length];
  const { model, mixer, actions, bones, mat, footageMat, outlineMat, surfMeshes, hullMeshes, headRest, spineRest } = useMemo(() => createDetroitCharacter(gltf, {
    outlineColor: pal.outline,
    fillColor: pal.fill,
    fillAlpha: 0.42,
    rimPower: 3.2,
    dotFreq: 52.0,
    outlinePx: 3.4,
  }), [gltf, pal]);

  const [motionData, setMotionData] = useState<MotionClipData | null>(null);
  useEffect(() => {
    setMotionData(null);
    if (!subject.motionClipFile) return;
    let dead = false;
    const base = sceneId === 'default' ? './' : `./scenes/${encodeURIComponent(sceneId)}/`;
    fetch(`${base}${subject.motionClipFile}`)
      .then((r) => (r.ok ? (r.json() as Promise<MotionClipData>) : null))
      .then((d) => { if (!dead && d && d.times?.length && d.tracks?.length) setMotionData(d); })
      .catch(() => {});
    return () => { dead = true; };
  }, [sceneId, subject.motionClipFile]);

  const customAction = useMemo(() => {
    if (!motionData) return null;
    const kfTracks = motionData.tracks.map((tr) =>
      tr.type === 'quaternion'
        ? new THREE.QuaternionKeyframeTrack(tr.name, motionData.times, tr.values)
        : new THREE.VectorKeyframeTrack(tr.name, motionData.times, tr.values),
    );
    const clip = new THREE.AnimationClip(motionData.name, -1, kfTracks);
    const act = mixer.clipAction(clip);
    act.setEffectiveWeight(1);
    act.play();
    return act;
  }, [motionData, mixer]);

  useEffect(() => {
    if (customAction) {
      actions.idle?.setEffectiveWeight(0);
      actions.walk?.setEffectiveWeight(0);
      actions.run?.setEffectiveWeight(0);
      model.rotation.y = 0;
    } else {
      model.rotation.y = Math.PI;
    }
    return () => {
      if (customAction) {
        customAction.stop();
        mixer.uncacheAction(customAction.getClip());
      }
    };
  }, [customAction, actions, model, mixer]);

  const st = useRef({
    yaw: 0, yawRate: 0, hy: 0, hp: 0, hl: 0, w: [0, 0], idle: 1, walk: 0, run: 0, speed: 0, lean: 0, drop: 0,
    init: false, lastT: -1, cut: 0, ankleRest: -1, footMode: false, tgt: [new THREE.Vector3(), new THREE.Vector3()], foot: new THREE.Vector3(),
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

    const useFootage = app.avatarMode !== 'outline' && feeds.some((fd) => fd.hasFrame());
    if (useFootage !== s.footMode) {
      s.footMode = useFootage;
      const tgtMat = useFootage ? footageMat : mat;
      for (const sm of surfMeshes) sm.material = tgtMat;
    }
    const showHull = app.avatarMode !== 'footage' || !useFootage;
    for (const hm of hullMeshes) hm.visible = showHull;
    if (useFootage) footageMat.bindFeeds(feeds, app.scanAnalysis);

    // fix 3: head, torso and each hand are drawn only when the engine frame says that part was seen.
    const cut = (es.head ? 0 : 1) + (es.torso ? 0 : 2);
    if (cut !== s.cut) {
      s.cut = cut;
      const planes = cut === 0 ? null : cut === 1 ? [HEAD_PLANE] : cut === 2 ? [TORSO_LO, TORSO_HI] : [BODY_PLANE];
      for (const m of [mat, footageMat, outlineMat]) {
        m.clipIntersection = cut === 2;
        m.clippingPlanes = planes;
        m.needsUpdate = true;
      }
    }
    g.visible = true;
    const partial = !es.head || !es.torso || !handsSeen[0] || !handsSeen[1];
    const incVal = partial ? 1.0 : 0.0;
    const tVal = reducedMotion() ? 0 : app.time;
    const dpr = gl.getPixelRatio();
    mat.detroitUniforms.uIncomplete.value = incVal;
    mat.detroitUniforms.uTime.value = tVal;
    outlineMat.outlineUniforms.uIncomplete.value = incVal;
    outlineMat.outlineUniforms.uTime.value = tVal;
    outlineMat.outlineUniforms.uResolution.value.set(size.width * dpr, size.height * dpr);
    (window as unknown as { __dummy: unknown }).__dummy = { pos: f.pos, drop: st.current.drop, ankleRest: st.current.ankleRest, headQ: bones.head.quaternion.toArray() };

    const timeMoved = Math.abs(app.time - s.lastT) > 1e-5;
    const jump = Math.abs(app.time - s.lastT) > 0.5;
    const mustPose = !s.init || app.playing || timeMoved;
    s.lastT = app.time;
    if (!mustPose) return;

    if (motionData && customAction) {
      s.init = true;
      const [rx, ry, rz] = sampleMotionRoot(motionData, app.time);
      const floorY = eng.scene.shell.min[1];
      g.position.set(rx, floorY + Math.max(-0.72, Math.min(0.25, ry)), rz);
      g.rotation.y = 0;
      leanG.rotation.z = 0;
      model.position.y = 0;
      model.rotation.y = 0;
      actions.idle?.setEffectiveWeight(0);
      actions.walk?.setEffectiveWeight(0);
      actions.run?.setEffectiveWeight(0);
      customAction.setEffectiveWeight(1);
      const t0 = motionData.times[0];
      const t1 = motionData.times[motionData.times.length - 1];
      mixer.setTime(Math.max(t0, Math.min(t1, app.time)));
      bones.lHand.scale.setScalar(handsSeen[0] ? 1 : 0.001);
      bones.rHand.scale.setScalar(handsSeen[1] ? 1 : 0.001);
      model.updateMatrixWorld(true);
      (window as unknown as { __dummy: unknown }).__dummy = { pos: [rx, floorY, rz], drop: 0, ankleRest: 0, headQ: bones.head.quaternion.toArray() };
      return;
    }

    dt = Math.min(dt, 0.1);
    const seenAt = (dt2: number) => demo || eng.subjectState(subject.id, app.time + dt2).kind === 'seen';
    const a0 = seenAt(-0.3) ? sample(track, app.time - 0.3) : null, a1 = seenAt(0.3) ? sample(track, app.time + 0.3) : null;
    const p0 = a0?.pos ?? f.pos, p1 = a1?.pos ?? f.pos;
    const speed = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) / Math.max(0.3, (a0 ? 0.3 : 0) + (a1 ? 0.3 : 0));
    const snap = !s.init || jump || !app.playing;
    if (snap) { s.yaw = f.heading; s.hy = f.headYaw; s.hp = f.headPitch; s.speed = speed; s.init = true; s.yawRate = 0; }
    s.speed = damp(s.speed, speed, 8, dt);
    const yawErr = wrap(f.heading - s.yaw);
    const newYaw = snap ? f.heading : wrap(s.yaw + yawErr * (1 - Math.exp(-7 * dt)));
    s.yawRate = snap ? 0 : damp(s.yawRate, dt > 0 ? wrap(newYaw - s.yaw) / dt : 0, 10, dt);
    s.yaw = newYaw;
    s.hy = snap ? f.headYaw : wrap(s.hy + wrap(f.headYaw - s.hy) * (1 - Math.exp(-5 * dt)));
    s.hp = snap ? f.headPitch : damp(s.hp, f.headPitch, 6, dt);
    g.position.set(f.pos[0], f.pos[1], f.pos[2]);
    g.rotation.y = s.yaw;
    s.lean = snap ? 0 : damp(s.lean, THREE.MathUtils.clamp(s.yawRate * 0.05 * Math.min(s.speed, 2), -0.1, 0.1), 6, dt);
    leanG.rotation.z = s.lean;

    const moving = smooth(0.05, 0.3, s.speed);
    const turnInPlace = (1 - moving) * smooth(0.3, 1.2, Math.abs(yawErr) * 4) * 0.5;
    const rT = smooth(1.8, 2.4, s.speed);
    const wT = Math.max(moving * (1 - rT), turnInPlace), iT = Math.max(0, 1 - wT - rT);
    const rate = 1 / FADE;
    if (snap) { s.walk = wT; s.run = rT; s.idle = iT; }
    else { s.walk = toward(s.walk, wT, rate, dt); s.run = toward(s.run, rT, rate, dt); s.idle = toward(s.idle, iT, rate, dt); }
    const tot = Math.max(0.001, s.idle + s.walk + s.run);
    actions.idle?.setEffectiveWeight(s.idle / tot); actions.walk?.setEffectiveWeight(s.walk / tot); actions.run?.setEffectiveWeight(s.run / tot);
    actions.walk?.setEffectiveTimeScale(turnInPlace > moving * 0.5 ? 0.6 : THREE.MathUtils.clamp(s.speed / WALK_SPEED, 0.4, 1.8));
    actions.run?.setEffectiveTimeScale(THREE.MathUtils.clamp(s.speed / RUN_SPEED, 0.6, 1.6));
    bones.spine.quaternion.copy(spineRest);
    bones.head.quaternion.copy(headRest);
    if (app.playing) mixer.update(dt);
    else mixer.setTime(app.time);

    // breathing (idle only): applied relative to fresh clip spine pose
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
    const dropTarget = THREE.MathUtils.clamp(low - s.ankleRest, -0.08, 0.08);
    s.drop = snap ? dropTarget : damp(s.drop, dropTarget, 20, dt);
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

    // head look-at without self-feedback: reset to bind/rest local quaternion before applying single-pass offset
    const rel = THREE.MathUtils.clamp(wrap(s.hy - s.yaw), -0.85, 0.85);
    s.hl = snap ? 1 : damp(s.hl, 1, 3, dt);
    bones.head.quaternion.copy(headRest);
    bones.head.updateWorldMatrix(true, false);
    bones.head.getWorldQuaternion(tmp.q);
    tmp.r.set(Math.cos(s.yaw), 0, -Math.sin(s.yaw));
    const dq = new THREE.Quaternion().setFromAxisAngle(tmp.y, rel * 0.72 * s.hl)
      .multiply(new THREE.Quaternion().setFromAxisAngle(tmp.r, THREE.MathUtils.clamp(s.hp, -0.5, 0.45) * 0.55 * s.hl));
    bones.head.parent!.getWorldQuaternion(tmp.pq);
    bones.head.quaternion.copy(tmp.pq.invert().multiply(dq).multiply(tmp.q));
    bones.head.updateWorldMatrix(true, true);
  });

  useEffect(() => () => { mixer.stopAllAction(); mat.dispose(); footageMat.dispose(); outlineMat.dispose(); }, [mixer, mat, footageMat, outlineMat]);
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

const DUMMY_SEEN_OUTLINE = new THREE.Color('#5eead4');
const DUMMY_SEEN_FILL = new THREE.Color('#0c3336');
const DUMMY_BLIND_OUTLINE = new THREE.Color('#f59e0b');
const DUMMY_BLIND_FILL = new THREE.Color('#3b1810');

/** User-controlled dotted transparent Probe Dummy. Turns amber when walking into a CCTV blind spot. */
function ProbeDummy({ model }: { model: EngineModel }) {
  const gltf = useGLTF(MODEL, false);
  const root = useRef<THREE.Group>(null);
  const [observed, setObserved] = useState(true);
  const [visible, setVisible] = useState(true);
  const { gl, size } = useThree();
  const { char, mixer, actions, bones, mat, outlineMat, headRest } = useMemo(() => {
    const c = createDetroitCharacter(gltf, {
      outlineColor: '#5eead4',
      fillColor: '#0c3336',
      fillAlpha: 0.24,
      rimPower: 2.1,
      dotFreq: 38.0,
      outlinePx: 2.6,
    });
    return { char: c.model, mixer: c.mixer, actions: c.actions, bones: c.bones, mat: c.mat, outlineMat: c.outlineMat, headRest: c.headRest };
  }, [gltf]);
  const st = useRef({ idle: 1, walk: 0, run: 0, speed: 0, ankleRest: -1, drop: 0, lastCheck: 0, obs: true });
  const tmp = useMemo(() => ({ v: new THREE.Vector3(), q: new THREE.Quaternion(), pq: new THREE.Quaternion(), y: new THREE.Vector3(0, 1, 0), r: new THREE.Vector3() }), []);

  useFrame(({ clock }, dt) => {
    const app = useApp.getState();
    const show = app.dummyEnabled && !(app.view === 'pov' && app.povActor === 'dummy');
    if (show !== visible) setVisible(show);
    const g = root.current;
    if (!g) return;
    g.visible = show;
    if (!show) return;

    dt = Math.min(dt, 0.1);
    const s = st.current;
    const rad = app.dummyYawDeg * D2R;
    g.position.set(app.dummyPos[0], app.dummyPos[1], app.dummyPos[2]);
    g.rotation.y = rad;

    s.speed = damp(s.speed, app.dummySpeed, 10, dt);
    const moving = smooth(0.05, 0.3, s.speed);
    const rT = smooth(1.8, 2.4, s.speed);
    const wT = moving * (1 - rT);
    const iT = Math.max(0, 1 - wT - rT);
    const rate = 1 / FADE;
    s.walk = toward(s.walk, wT, rate, dt); s.run = toward(s.run, rT, rate, dt); s.idle = toward(s.idle, iT, rate, dt);
    const tot = Math.max(0.001, s.idle + s.walk + s.run);
    actions.idle?.setEffectiveWeight(s.idle / tot); actions.walk?.setEffectiveWeight(s.walk / tot); actions.run?.setEffectiveWeight(s.run / tot);
    actions.walk?.setEffectiveTimeScale(THREE.MathUtils.clamp(s.speed / WALK_SPEED, 0.4, 1.8));
    actions.run?.setEffectiveTimeScale(THREE.MathUtils.clamp(s.speed / RUN_SPEED, 0.6, 1.6));
    mixer.update(dt);

    const ankleY = (b: THREE.Bone) => b.getWorldPosition(tmp.v).y - g.position.y;
    if (s.ankleRest < 0) s.ankleRest = Math.min(ankleY(bones.lFoot), ankleY(bones.rFoot));
    const low = Math.min(ankleY(bones.lFoot), ankleY(bones.rFoot)) + s.drop;
    s.drop = damp(s.drop, THREE.MathUtils.clamp(low - s.ankleRest, -0.08, 0.08), 20, dt);
    char.position.y = -s.drop;
    char.updateMatrixWorld(true);

    // Head pitch tilt (reset rest first so rotation never accumulates across frames)
    bones.head.quaternion.copy(headRest);
    bones.head.updateWorldMatrix(true, false);
    bones.head.getWorldQuaternion(tmp.q);
    tmp.r.set(Math.cos(rad), 0, -Math.sin(rad));
    const dq = new THREE.Quaternion().setFromAxisAngle(tmp.r, THREE.MathUtils.clamp(app.dummyPitchDeg * D2R, -0.6, 0.5) * 0.6);
    bones.head.parent!.getWorldQuaternion(tmp.pq);
    bones.head.quaternion.copy(tmp.pq.invert().multiply(dq).multiply(tmp.q));
    bones.head.updateWorldMatrix(true, true);

    const now = performance.now();
    if (now - s.lastCheck > 80) {
      s.lastCheck = now;
      try {
        const res = model.probeDummy(app.dummyPos, app.dummyYawDeg, Math.round(app.time * 1000));
        if (res.observed !== s.obs) {
          s.obs = res.observed;
          setObserved(res.observed);
        }
      } catch { /* ignore transient placement error */ }
    }
    const dpr = gl.getPixelRatio();
    mat.detroitUniforms.uOutlineColor.value.copy(s.obs ? DUMMY_SEEN_OUTLINE : DUMMY_BLIND_OUTLINE);
    mat.detroitUniforms.uFillColor.value.copy(s.obs ? DUMMY_SEEN_FILL : DUMMY_BLIND_FILL);
    mat.detroitUniforms.uTime.value = reducedMotion() ? 0 : clock.elapsedTime;
    outlineMat.outlineUniforms.uOutlineColor.value.copy(s.obs ? DUMMY_SEEN_OUTLINE : DUMMY_BLIND_OUTLINE);
    outlineMat.outlineUniforms.uTime.value = reducedMotion() ? 0 : clock.elapsedTime;
    outlineMat.outlineUniforms.uResolution.value.set(size.width * dpr, size.height * dpr);
  });

  useEffect(() => () => { mixer.stopAllAction(); mat.dispose(); outlineMat.dispose(); }, [mixer, mat, outlineMat]);

  return (
    <group ref={root}>
      <primitive object={char} />
      <mesh position={[0, 0.015, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.2, 0.24, 32]} />
        <meshBasicMaterial color={observed ? '#5eead4' : '#f59e0b'} transparent opacity={0.7} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      <Html position={[0, 1.92, 0]} center zIndexRange={[5, 0]}>
        <div className={observed ? 'pinlabel probe ok' : 'pinlabel probe blind'}>
          PROBE DUMMY · {observed ? 'OBSERVED' : 'BLIND SPOT'}
        </div>
      </Html>
    </group>
  );
}

/** Eye frustum + live Person-to-Person sightline rays (CON-HUMAN). Drawn in 3D/Orbit/Peel views when showCones is on. */
function HumanSightlineOverlay({ model }: { model: EngineModel }) {
  const coneRef = useRef<THREE.LineSegments>(null);
  const seenRef = useRef<THREE.LineSegments>(null);
  const blockedRef = useRef<THREE.LineSegments>(null);

  const geos = useMemo(() => {
    const frustum = new THREE.BufferGeometry();
    const f = new Float32Array(24 * 3); // 8 edges + 4 far edges
    const range = 2.8;
    const tanV = Math.tan((65 * Math.PI) / 360);
    const tanH = tanV * (16 / 9);
    const hh = range * tanV, hw = range * tanH;
    const corners = [[-hw, hh, -range], [hw, hh, -range], [hw, -hh, -range], [-hw, -hh, -range]];
    let k = 0;
    const push = (a: number[], b: number[]) => {
      f[k++] = a[0]; f[k++] = a[1]; f[k++] = a[2];
      f[k++] = b[0]; f[k++] = b[1]; f[k++] = b[2];
    };
    for (let i = 0; i < 4; i++) {
      push([0, 0, 0], corners[i]);
      push(corners[i], corners[(i + 1) % 4]);
    }
    frustum.setAttribute('position', new THREE.BufferAttribute(f, 3));

    const mkRayGeo = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(32 * 3), 3));
      g.setDrawRange(0, 0);
      return g;
    };
    return { frustum, seen: mkRayGeo(), blocked: mkRayGeo() };
  }, []);

  useEffect(() => () => { geos.frustum.dispose(); geos.seen.dispose(); geos.blocked.dispose(); }, [geos]);

  useFrame(() => {
    const app = useApp.getState();
    const cone = coneRef.current, sMesh = seenRef.current, bMesh = blockedRef.current;
    if (!cone || !sMesh || !bMesh) return;

    const showOverlay = app.showCones && !app.lowQuality && app.view !== 'pov';
    if (!showOverlay || (app.povActor === 'dummy' && !app.dummyEnabled)) {
      cone.visible = sMesh.visible = bMesh.visible = false;
      return;
    }

    const tMs = Math.round(app.time * 1000);
    let obs: HumanObserver | null = null;
    if (app.povActor === 'dummy') {
      obs = { kind: 'dummy', floorPos: app.dummyPos, yawDeg: app.dummyYawDeg, pitchDeg: app.dummyPitchDeg };
    } else {
      const sp = model.subjectPoseAt(app.povActor, app.time);
      if (sp && sp.observed && sp.headSeen) {
        obs = {
          kind: 'subject', id: app.povActor, observed: sp.observed, headSeen: sp.headSeen,
          floorPos: sp.floorPos, yawDeg: sp.headYawDeg, pitchDeg: sp.headPitchDeg,
        };
      }
    }

    if (!obs) {
      cone.visible = sMesh.visible = bMesh.visible = false;
      return;
    }

    const eye: [number, number, number] = [obs.floorPos[0], obs.floorPos[1] + 1.6, obs.floorPos[2]];
    cone.visible = true;
    cone.position.set(eye[0], eye[1], eye[2]);
    cone.rotation.set(obs.pitchDeg * D2R, obs.yawDeg * D2R, 0, 'YXZ');

    const targets: { tgt: HumanTarget; head: [number, number, number]; torso: [number, number, number] }[] = [];
    if (app.povActor !== 'dummy' && app.dummyEnabled) {
      targets.push({
        tgt: { kind: 'dummy', floorPos: app.dummyPos },
        head: [app.dummyPos[0], app.dummyPos[1] + 1.6, app.dummyPos[2]],
        torso: [app.dummyPos[0], app.dummyPos[1] + 1.2, app.dummyPos[2]],
      });
    }
    for (const sub of model.scenario?.subjects ?? []) {
      if (sub.id === app.povActor) continue;
      const tp = model.subjectPoseAt(sub.id, app.time);
      if (!tp || !tp.observed) continue;
      targets.push({
        tgt: {
          kind: 'subject', id: sub.id, observed: tp.observed, headSeen: tp.headSeen, torsoSeen: tp.torsoSeen,
          handsSeen: tp.handsSeen, floorPos: tp.floorPos, handsWorld: tp.handsWorld,
        },
        head: [tp.floorPos[0], tp.floorPos[1] + 1.6, tp.floorPos[2]],
        torso: [tp.floorPos[0], tp.floorPos[1] + 1.2, tp.floorPos[2]],
      });
    }

    const seenArr = geos.seen.getAttribute('position') as THREE.BufferAttribute;
    const blkArr = geos.blocked.getAttribute('position') as THREE.BufferAttribute;
    let si = 0, bi = 0;
    const pushSeg = (arr: THREE.BufferAttribute, idx: number, p: [number, number, number]) => {
      if (idx + 2 > arr.count) return idx;
      arr.setXYZ(idx, eye[0], eye[1], eye[2]);
      arr.setXYZ(idx + 1, p[0], p[1], p[2]);
      return idx + 2;
    };

    for (const item of targets) {
      try {
        const res = model.humanSightline(obs, item.tgt, tMs);
        if (res.status !== 'OK' || !res.parts) continue;
        if (res.parts.head.state === 'SEEN') si = pushSeg(seenArr, si, item.head);
        else if (res.parts.head.state !== 'TARGET_PART_UNVERIFIED') bi = pushSeg(blkArr, bi, item.head);
        if (res.parts.torso.state === 'SEEN') si = pushSeg(seenArr, si, item.torso);
        else if (res.parts.torso.state !== 'TARGET_PART_UNVERIFIED') bi = pushSeg(blkArr, bi, item.torso);
      } catch { /* ignore transient placement error */ }
    }

    seenArr.needsUpdate = true;
    blkArr.needsUpdate = true;
    geos.seen.setDrawRange(0, si);
    geos.blocked.setDrawRange(0, bi);
    sMesh.visible = si > 0;
    bMesh.visible = bi > 0;
  });

  return (
    <group>
      <lineSegments ref={coneRef} geometry={geos.frustum} visible={false}>
        <lineBasicMaterial color="#5eead4" transparent opacity={0.35} toneMapped={false} />
      </lineSegments>
      <lineSegments ref={seenRef} geometry={geos.seen} visible={false}>
        <lineBasicMaterial color="#34d399" transparent opacity={0.8} toneMapped={false} />
      </lineSegments>
      <lineSegments ref={blockedRef} geometry={geos.blocked} visible={false}>
        <lineBasicMaterial color="#f43f5e" transparent opacity={0.65} toneMapped={false} />
      </lineSegments>
    </group>
  );
}

/**
 * Subjects from the engine. A body is drawn only while `subjectState` is "seen". When it is not,
 * the body is hidden and a pin marks the last observed position (none if the subject was never observed).
 * With an engine error (for example SCALE_MISMATCH) nothing is drawn for the subjects.
 */
export function SubjectLayer() {
  const model = useApp((s) => s.model);
  const cams = useApp((s) => s.cams);
  const sceneId = useApp((s) => s.sceneId);
  const avatarMode = useApp((s) => s.avatarMode);
  const dummyEnabled = useApp((s) => s.dummyEnabled);
  const demo = demoAssumption() !== null;
  const subjects = (model?.scenario?.subjects ?? []) as unknown as Subject[];
  const feeds = useCameraFootageFeeds(cams, sceneId, avatarMode !== 'outline' && subjects.length > 0);
  const tracks = useMemo(() => subjects.map((s) => buildTrack(s.frames, model?.frames.get(s.id) ?? [])), [subjects, model]);
  if (!model) return null;
  const showSubjects = subjects.length > 0 && (!model.runError || demo);
  return (
    <>
      {showSubjects && subjects.map((s, i) => (
        <group key={s.id}>
          <Dummy subject={s} track={tracks[i]} index={i} eng={model} demo={demo} feeds={feeds} />
          {!demo && <Pin id={s.id} label={s.label ?? s.id} model={model} />}
        </group>
      ))}
      {showSubjects && !demo && <GapPins model={model} />}
      {!model.runError && dummyEnabled && <ProbeDummy model={model} />}
      {!model.runError && <HumanSightlineOverlay model={model} />}
    </>
  );
}
