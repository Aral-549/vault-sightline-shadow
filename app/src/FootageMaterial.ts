import { useEffect, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useApp, type Camera } from './store';

const D2R = Math.PI / 180;
let nextFootageId = 1;

export interface FootageFeed {
  camId: string;
  rgbTex: THREE.VideoTexture;
  maskTex: THREE.VideoTexture;
  viewProj: THREE.Matrix4;
  camPos: THREE.Vector3;
  rgbEl: HTMLVideoElement;
  maskEl: HTMLVideoElement;
  hasFrame: () => boolean;
}

function buildViewProj(cam: Camera): THREE.Matrix4 {
  const w = cam.resolution?.[0] ?? 1920;
  const h = cam.resolution?.[1] ?? 1080;
  const c = new THREE.PerspectiveCamera(cam.fovDeg, w / Math.max(1, h), 0.1, 45);
  c.position.set(cam.position[0], cam.position[1], cam.position[2]);
  c.rotation.set(cam.pitchDeg * D2R, cam.yawDeg * D2R, (cam.projRollDeg ?? cam.rollDeg ?? 0) * D2R, 'YXZ');
  c.updateMatrixWorld(true);
  c.updateProjectionMatrix();
  return new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
}

function makeVideoEl(src: string): HTMLVideoElement {
  const v = document.createElement('video');
  v.src = src;
  v.muted = true;
  v.playsInline = true;
  v.crossOrigin = 'anonymous';
  v.preload = 'auto';
  v.loop = false;
  return v;
}

/**
 * Loads synchronized RGB + SAM 2.1 Tiny mask video streams for cameras declaring `videoFile` + `maskFile`.
 * Keeps `currentTime` and play/pause locked cleanly to master timeline `app.time` / `app.playing`.
 */
export function useCameraFootageFeeds(cams: Camera[], sceneId: string, active: boolean): FootageFeed[] {
  const [feeds, setFeeds] = useState<FootageFeed[]>([]);

  useEffect(() => {
    const withMedia = cams.filter((c) => c.videoFile && c.maskFile).slice(0, 4);
    if (!active || !withMedia.length) {
      setFeeds([]);
      return;
    }
    const base = sceneId === 'default' ? './' : `./scenes/${encodeURIComponent(sceneId)}/`;
    const created: FootageFeed[] = [];
    for (const c of withMedia) {
      const rgbEl = makeVideoEl(`${base}${c.videoFile}`);
      const maskEl = makeVideoEl(`${base}${c.maskFile}`);
      const rgbTex = new THREE.VideoTexture(rgbEl);
      rgbTex.colorSpace = THREE.SRGBColorSpace;
      rgbTex.minFilter = THREE.LinearFilter;
      rgbTex.magFilter = THREE.LinearFilter;
      rgbTex.generateMipmaps = false;

      const maskTex = new THREE.VideoTexture(maskEl);
      maskTex.minFilter = THREE.LinearFilter;
      maskTex.magFilter = THREE.LinearFilter;
      maskTex.generateMipmaps = false;

      const onRgbReady = () => { if (rgbEl.readyState >= 2) rgbTex.needsUpdate = true; };
      const onMaskReady = () => { if (maskEl.readyState >= 2) maskTex.needsUpdate = true; };
      rgbEl.addEventListener('seeked', onRgbReady);
      rgbEl.addEventListener('loadeddata', onRgbReady);
      maskEl.addEventListener('seeked', onMaskReady);
      maskEl.addEventListener('loadeddata', onMaskReady);

      created.push({
        camId: c.id,
        rgbTex,
        maskTex,
        viewProj: buildViewProj(c),
        camPos: new THREE.Vector3(c.position[0], c.position[1], c.position[2]),
        rgbEl,
        maskEl,
        hasFrame: () => rgbEl.readyState >= 2 && maskEl.readyState >= 2,
        disposeListeners: () => {
          rgbEl.removeEventListener('seeked', onRgbReady);
          rgbEl.removeEventListener('loadeddata', onRgbReady);
          maskEl.removeEventListener('seeked', onMaskReady);
          maskEl.removeEventListener('loadeddata', onMaskReady);
        },
      } as FootageFeed & { disposeListeners: () => void });
    }
    setFeeds(created);
    return () => {
      for (const f of created) {
        (f as FootageFeed & { disposeListeners?: () => void }).disposeListeners?.();
        f.rgbEl.pause();
        f.maskEl.pause();
        f.rgbEl.removeAttribute('src');
        f.maskEl.removeAttribute('src');
        f.rgbEl.load();
        f.maskEl.load();
        f.rgbTex.dispose();
        f.maskTex.dispose();
      }
    };
  }, [cams, sceneId, active]);

  useFrame(() => {
    if (!feeds.length) return;
    const { time, playing } = useApp.getState();
    for (const f of feeds) {
      for (const el of [f.rgbEl, f.maskEl]) {
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 9999;
        const targetT = Math.max(0, Math.min(dur - 0.02, time));
        if (playing) {
          if (el.paused && el.readyState >= 2 && targetT < dur - 0.05) {
            void el.play().catch(() => {});
          }
          if (!el.seeking && Math.abs(el.currentTime - targetT) > 0.25) {
            el.currentTime = targetT;
          }
        } else {
          if (!el.paused) el.pause();
          if (!el.seeking && el.readyState >= 1 && Math.abs(el.currentTime - targetT) > 0.045) {
            el.currentTime = targetT;
          }
        }
      }
      if (f.rgbEl.readyState >= 2 && !f.rgbEl.seeking) f.rgbTex.needsUpdate = true;
      if (f.maskEl.readyState >= 2 && !f.maskEl.seeking) f.maskTex.needsUpdate = true;
    }
  });

  return feeds;
}

const FALLBACK_TEX = (() => {
  const c = new Uint8Array([0, 0, 0, 255]);
  const t = new THREE.DataTexture(c, 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
})();

/**
 * Projective multi-camera CCTV texture shader for skinned Mixamo bodies (`3D + Footage` & `Hybrid`).
 * Writes hardware stencil = 1 identical to `DetroitMaterial` so `DetroitOutlineMaterial` can outline it cleanly.
 */
export class ProjectiveFootageMaterial extends THREE.MeshBasicMaterial {
  readonly footageUniforms: Record<string, { value: unknown }>;
  private readonly cacheId = nextFootageId++;

  constructor(fillColor: THREE.ColorRepresentation = '#0b1018', outlineColor: THREE.ColorRepresentation = '#facc15') {
    super({
      color: 0xffffff,
      transparent: true,
      depthWrite: true,
      side: THREE.FrontSide,
      toneMapped: false,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
    });

    const idMat = new THREE.Matrix4();
    const zeroVec = new THREE.Vector3();
    this.footageUniforms = {
      uFillColor: { value: new THREE.Color(fillColor) },
      uOutlineColor: { value: new THREE.Color(outlineColor) },
      uScan: { value: 0.0 },
      uVid0: { value: FALLBACK_TEX }, uMsk0: { value: FALLBACK_TEX }, uVP0: { value: idMat }, uPos0: { value: zeroVec }, uOn0: { value: 0 },
      uVid1: { value: FALLBACK_TEX }, uMsk1: { value: FALLBACK_TEX }, uVP1: { value: idMat }, uPos1: { value: zeroVec }, uOn1: { value: 0 },
      uVid2: { value: FALLBACK_TEX }, uMsk2: { value: FALLBACK_TEX }, uVP2: { value: idMat }, uPos2: { value: zeroVec }, uOn2: { value: 0 },
      uVid3: { value: FALLBACK_TEX }, uMsk3: { value: FALLBACK_TEX }, uVP3: { value: idMat }, uPos3: { value: zeroVec }, uOn3: { value: 0 },
    };

    this.customProgramCacheKey = () => `proj-footage-v1-${this.cacheId}`;

    this.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.footageUniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vFootWorldPos;
          varying vec3 vFootWorldNormal;
          varying vec3 vFootViewPos;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          #if !defined( USE_ENVMAP ) && !defined( USE_SKINNING )
            vec3 fViewN = normalize( normalMatrix * vec3( normal ) );
          #else
            vec3 fViewN = normalize( transformedNormal );
          #endif
          vFootWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
          vFootWorldNormal = normalize( ( inverse( viewMatrix ) * vec4( fViewN, 0.0 ) ).xyz );
          vFootViewPos = mvPosition.xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uFillColor;
          uniform vec3 uOutlineColor;
          uniform float uScan;
          uniform sampler2D uVid0, uMsk0, uVid1, uMsk1, uVid2, uMsk2, uVid3, uMsk3;
          uniform mat4 uVP0, uVP1, uVP2, uVP3;
          uniform vec3 uPos0, uPos1, uPos2, uPos3;
          uniform float uOn0, uOn1, uOn2, uOn3;
          varying vec3 vFootWorldPos;
          varying vec3 vFootWorldNormal;
          varying vec3 vFootViewPos;

          vec4 sampleCamProj( sampler2D vid, sampler2D msk, mat4 vp, vec3 cPos, float onFlag, vec3 wPos, vec3 wNorm ) {
            if ( onFlag < 0.5 ) return vec4( 0.0 );
            vec4 clip = vp * vec4( wPos, 1.0 );
            if ( clip.w <= 0.05 ) return vec4( 0.0 );
            vec2 ndc = clip.xy / clip.w;
            vec2 uv = ndc * 0.5 + 0.5;
            if ( any( lessThan( uv, vec2( 0.01 ) ) ) || any( greaterThan( uv, vec2( 0.99 ) ) ) ) return vec4( 0.0 );
            float facing = max( dot( wNorm, normalize( cPos - wPos ) ), 0.0 );
            float fWeight = pow( 0.14 + 0.86 * facing, 1.35 );
            float mRaw = texture2D( msk, uv ).r;
            float mCore = smoothstep( 0.55, 0.86, mRaw );
            if ( mCore > 0.02 ) {
              float w = mCore * fWeight;
              return vec4( texture2D( vid, uv ).rgb * w, w );
            }
            // Zero-bleed border recovery: gather strictly high-confidence interior person pixels within ~6 px
            vec2 stepUv = vec2( 0.0085, 0.014 );
            vec3 accC = vec3( 0.0 );
            float accM = 0.0;
            for ( int k = 0; k < 8; k++ ) {
              float ang = float( k ) * 0.785398;
              vec2 nuv = clamp( uv + vec2( cos( ang ), sin( ang ) ) * stepUv, vec2( 0.01 ), vec2( 0.99 ) );
              float nm = smoothstep( 0.72, 0.94, texture2D( msk, nuv ).r );
              if ( nm > 0.05 ) {
                accC += texture2D( vid, nuv ).rgb * nm;
                accM += nm;
              }
            }
            if ( accM <= 0.05 ) return vec4( 0.0 );
            float w = min( 1.0, accM * 0.45 ) * 0.65 * fWeight;
            return vec4( ( accC / accM ) * w, w );
          }`,
        )
        .replace(
          '#include <opaque_fragment>',
          `vec3 wN = normalize( vFootWorldNormal );
          vec4 acc = sampleCamProj( uVid0, uMsk0, uVP0, uPos0, uOn0, vFootWorldPos, wN );
          acc += sampleCamProj( uVid1, uMsk1, uVP1, uPos1, uOn1, vFootWorldPos, wN );
          acc += sampleCamProj( uVid2, uMsk2, uVP2, uPos2, uOn2, vFootWorldPos, wN );
          acc += sampleCamProj( uVid3, uMsk3, uVP3, uPos3, uOn3, vFootWorldPos, wN );

          vec3 vN = normalize( ( viewMatrix * vec4( wN, 0.0 ) ).xyz );
          float ndotv = clamp( abs( dot( vN, normalize( -vFootViewPos ) ) ), 0.0, 1.0 );
          float rim = pow( 1.0 - ndotv, 2.6 );

          vec3 baseCol = mix( uFillColor * 0.45, vec3( 0.05, 0.08, 0.13 ), 0.45 + 0.55 * ( 0.5 + 0.5 * wN.y ) );
          vec3 col = acc.a > 0.03 ? ( acc.rgb / acc.a ) : mix( baseCol, uOutlineColor, rim * 0.35 );
          if ( uScan > 0.02 ) {
            col = mix( col, mix( col, vec3( 0.22, 0.72, 0.98 ), 0.35 ), uScan );
          }
          float alpha = acc.a > 0.03 ? clamp( 0.88 + 0.12 * acc.a, 0.0, 1.0 ) : 0.76;
          gl_FragColor = vec4( col, alpha );`,
        );
    };
  }

  bindFeeds(feeds: FootageFeed[], scanAnalysis: boolean) {
    this.footageUniforms.uScan.value = scanAnalysis ? 1.0 : 0.0;
    for (let i = 0; i < 4; i++) {
      const f = feeds[i];
      if (f && f.hasFrame()) {
        this.footageUniforms[`uVid${i}`].value = f.rgbTex;
        this.footageUniforms[`uMsk${i}`].value = f.maskTex;
        this.footageUniforms[`uVP${i}`].value = f.viewProj;
        this.footageUniforms[`uPos${i}`].value = f.camPos;
        this.footageUniforms[`uOn${i}`].value = 1;
      } else {
        this.footageUniforms[`uOn${i}`].value = 0;
      }
    }
  }
}
