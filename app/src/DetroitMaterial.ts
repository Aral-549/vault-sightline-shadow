import * as THREE from 'three';

export interface DetroitPaletteEntry {
  outline: string;
  fill: string;
  label: string;
}

/** Per-subject high-contrast Detroit forensic palette (dark smoky glass interior + vivid outer contour). */
export const SUBJECT_PALETTE: DetroitPaletteEntry[] = [
  { outline: '#facc15', fill: '#0b0903', label: 'Amber Gold' },
  { outline: '#38bdf8', fill: '#030b11', label: 'Ice Cyan' },
  { outline: '#34d399', fill: '#030f0b', label: 'Emerald' },
  { outline: '#c084fc', fill: '#0d0514', label: 'Violet' },
  { outline: '#fb7185', fill: '#120407', label: 'Coral' },
];

export const OBJECT_PALETTE = {
  outline: '#f43f5e',
  fill: '#180509',
  edge: '#ff4d6d',
};

export interface DetroitMaterialOptions {
  outlineColor?: THREE.ColorRepresentation;
  fillColor?: THREE.ColorRepresentation;
  fillAlpha?: number;
  rimPower?: number;
  dotFreq?: number;
  incomplete?: number;
  outlinePx?: number;
}

export interface DetroitUniforms {
  uOutlineColor: { value: THREE.Color };
  uFillColor: { value: THREE.Color };
  uFillAlpha: { value: number };
  uRimPower: { value: number };
  uDotFreq: { value: number };
  uIncomplete: { value: number };
  uTime: { value: number };
}

export interface DetroitOutlineUniforms {
  uOutlineColor: { value: THREE.Color };
  uOutlinePx: { value: number };
  uIncomplete: { value: number };
  uTime: { value: number };
  uResolution: { value: THREE.Vector2 };
}

let nextCacheId = 1;

/**
 * Pass 1 (Body): Dark smoky translucent interior shader for Detroit-style silhouettes.
 * Stamps hardware stencil = 1 where visible so Pass 2 (`DetroitOutlineMaterial`) only draws
 * the pure outer contour ring without any interior seam clutter.
 */
export class DetroitMaterial extends THREE.MeshBasicMaterial {
  readonly detroitUniforms: DetroitUniforms;
  private readonly cacheId = nextCacheId++;

  constructor(opts: DetroitMaterialOptions = {}) {
    super({
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      toneMapped: false,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
    });

    this.detroitUniforms = {
      uOutlineColor: { value: new THREE.Color(opts.outlineColor ?? '#facc15') },
      uFillColor: { value: new THREE.Color(opts.fillColor ?? '#060a10') },
      uFillAlpha: { value: opts.fillAlpha ?? 0.42 },
      uRimPower: { value: opts.rimPower ?? 3.2 },
      uDotFreq: { value: opts.dotFreq ?? 52.0 },
      uIncomplete: { value: opts.incomplete ?? 0.0 },
      uTime: { value: 0 },
    };

    this.customProgramCacheKey = () => `detroit-body-v5-${this.cacheId}`;

    this.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.detroitUniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vDetroitNormal;
          varying vec3 vDetroitViewPos;
          varying vec3 vDetroitWorldPos;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          #if !defined( USE_ENVMAP ) && !defined( USE_SKINNING )
            vec3 dNorm = normalMatrix * vec3( normal );
          #else
            vec3 dNorm = transformedNormal;
          #endif
          vDetroitNormal = normalize( dNorm );
          vDetroitViewPos = mvPosition.xyz;
          vDetroitWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uOutlineColor;
          uniform vec3 uFillColor;
          uniform float uFillAlpha;
          uniform float uRimPower;
          uniform float uDotFreq;
          uniform float uIncomplete;
          uniform float uTime;
          varying vec3 vDetroitNormal;
          varying vec3 vDetroitViewPos;
          varying vec3 vDetroitWorldPos;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `vec3 dN = normalize( vDetroitNormal );
          vec3 dV = normalize( -vDetroitViewPos );
          float ndotv = clamp( abs( dot( dN, dV ) ), 0.0, 1.0 );
          float rim = pow( 1.0 - ndotv, uRimPower );

          float scan = 0.88 + 0.12 * sin( vDetroitWorldPos.y * 140.0 - uTime * 1.4 );
          float microGrid = 0.85 + 0.15 * step( 0.35, fract( ( vDetroitWorldPos.y + vDetroitWorldPos.x * 0.5 ) * uDotFreq ) );
          float creaseRim = smoothstep( 0.62, 0.96, rim );

          vec3 col = mix( uFillColor, uOutlineColor, creaseRim * 0.42 );
          float alpha = clamp( uFillAlpha * scan * microGrid + creaseRim * 0.28, 0.0, 0.68 );
          gl_FragColor = vec4( col, alpha );`,
        );
    };
  }
}

/**
 * Pass 2 (Perimeter Contour): Screen-space constant-width hardware-stenciled outline (`NotEqual` stencil 1).
 * Uses `DoubleSide` extruded isotropically in screen pixels so front/edge contours never sink into walls behind subjects.
 */
export class DetroitOutlineMaterial extends THREE.MeshBasicMaterial {
  readonly outlineUniforms: DetroitOutlineUniforms;
  private readonly cacheId = nextCacheId++;

  constructor(opts: DetroitMaterialOptions = {}) {
    super({
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: false,
      stencilWrite: true,
      stencilWriteMask: 0x00,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp,
    });

    this.outlineUniforms = {
      uOutlineColor: { value: new THREE.Color(opts.outlineColor ?? '#facc15') },
      uOutlinePx: { value: opts.outlinePx ?? 3.2 },
      uIncomplete: { value: opts.incomplete ?? 0.0 },
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(1360, 840) },
    };

    this.customProgramCacheKey = () => `detroit-hull-v5-${this.cacheId}`;

    this.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.outlineUniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uOutlinePx;
          uniform vec2 uResolution;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          #if !defined( USE_ENVMAP ) && !defined( USE_SKINNING )
            vec3 hullViewN = normalize( normalMatrix * vec3( normal ) );
          #else
            vec3 hullViewN = normalize( transformedNormal );
          #endif
          float xyLen = length( hullViewN.xy );
          if ( xyLen > 1e-4 ) {
            vec2 pxStep = ( hullViewN.xy / xyLen ) * ( uOutlinePx * max( 0.05, gl_Position.w ) * 2.0 / max( uResolution, vec2( 1.0 ) ) );
            gl_Position.xy += pxStep;
          }`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uOutlineColor;
          uniform float uIncomplete;
          uniform float uTime;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `float dash = uIncomplete > 0.5
            ? ( 0.5 + 0.5 * step( 0.25, fract( ( gl_FragCoord.x + gl_FragCoord.y ) * 0.09 - uTime * 1.2 ) ) )
            : 1.0;
          gl_FragColor = vec4( uOutlineColor * 1.35, dash * 0.98 );`,
        );
    };
  }
}
