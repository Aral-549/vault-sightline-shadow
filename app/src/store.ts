import { create } from 'zustand';
import type { EngineModel, EngineErr } from './engineBridge';

export type Vec3 = [number, number, number];
export interface Camera { id: string; label: string; position: Vec3; yawDeg: number; pitchDeg: number; rollDeg: number; fovDeg: number; resolution?: [number, number]; }
export interface Box { id: string; label: string; min: Vec3; max: Vec3; basis?: string; }
export interface Keyframe { t: number; rotYDeg: number; pos: Vec3; }
export interface Occluder { id: string; label: string; pivot: Vec3; localMin: Vec3; localMax: Vec3; keyframes: Keyframe[]; }
export interface RoomShell {
  pointsTransform: { scale: number; rotation3x3: number[][]; translation: Vec3; scaleUncertainty?: string; scaleRef?: { basis?: string } };
  shell: { size: Vec3; surfaces: { ceiling: { y: number } }; doorOpening?: { x0: number; x1: number; height: number } };
  furniture: Box[];
  occluders: Occluder[];
  cameras: Camera[];
}

export type ViewKind = 'cctv' | 'pov' | 'orbit';

interface AppState {
  shell: RoomShell | null;
  scenarioRaw: unknown | null;
  cams: Camera[];                 // effective cameras: shell cameras plus planner edits
  validCams: Camera[];            // the cameras of the last engine model that built. The CCTV view uses these (M5).
  model: EngineModel | null;      // last valid engine model
  engineError: EngineErr | null;  // the newest engine error, never turned into "not visible"
  view: ViewKind;
  camIdx: number;
  peeled: boolean;                // Mode 1: frozen + off-axis
  playing: boolean;
  resumeAfterPeel: boolean;
  time: number;                   // master clock, seconds
  duration: number;
  lowQuality: boolean;
  showProxies: boolean;
  plannerOpen: boolean;
  showCones: boolean;             // PBR only: additive camera view cones
  dragging: boolean;              // a planner camera is being dragged: orbit must not move
  loaded: boolean;
  set: (p: Partial<AppState>) => void;
}

export const useApp = create<AppState>((set) => ({
  shell: null, scenarioRaw: null, cams: [], validCams: [], model: null, engineError: null,
  view: 'cctv', camIdx: 0, peeled: false, playing: false, resumeAfterPeel: false,
  time: 0, duration: 12, lowQuality: false, showProxies: /* pbr: edges off by default */ ['points', 'boxes'].includes(new URLSearchParams(location.search).get('render') ?? ''), plannerOpen: false, showCones: true, dragging: false, loaded: false,
  set: (p) => set(p),
}));

(window as unknown as { __app: unknown }).__app = useApp; // test hook for screenshots

export const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** `?render=pbr` (default) draws the stylised skin. `?render=points` draws the scan points. `?render=boxes` hides them: shell, boxes and shadows only. */
export const renderMode = (): 'pbr' | 'points' | 'boxes' => {
  const r = new URLSearchParams(location.search).get('render');
  return r === 'boxes' ? 'boxes' : r === 'points' ? 'points' : 'pbr';
};
