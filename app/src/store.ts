import { create } from 'zustand';
import type { EngineModel, EngineErr } from './engineBridge';

export type Vec3 = [number, number, number];
export interface Camera {
  id: string; label: string; position: Vec3; yawDeg: number; pitchDeg: number; rollDeg: number; fovDeg: number;
  projRollDeg?: number; resolution?: [number, number]; videoFile?: string; maskFile?: string;
}
export interface Box { id: string; label: string; min: Vec3; max: Vec3; basis?: string; }
export interface Keyframe { t: number; rotYDeg: number; pos: Vec3; }
export interface Occluder { id: string; label: string; pivot: Vec3; localMin: Vec3; localMax: Vec3; keyframes: Keyframe[]; }
export interface RoomShell {
  generator?: { script?: string; sourceScan?: string; vertices?: number; sceneGlb?: string; recording?: string; egobodyScene?: string };
  pointsTransform: { scale: number; rotation3x3: number[][]; translation: Vec3; scaleUncertainty?: string; scaleRef?: { basis?: string } };
  shell: { size: Vec3; surfaces: { ceiling: { y: number } }; doorOpening?: { x0: number; x1: number; height: number } };
  furniture: Box[];
  occluders: Occluder[];
  cameras: Camera[];
}

export type ViewKind = 'cctv' | 'free' | 'pov' | 'orbit';
export type PovActor = 'dummy' | string;
export type AvatarMode = 'hybrid' | 'footage' | 'outline';
export interface SceneMeta {
  id: string;
  label: string;
  createdAt?: string;
  points?: number;
  clusters?: number;
  hasScenario?: boolean;
}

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
  scanAnalysis: boolean;          // Connor blue dotted/lined reconstruction mode
  playing: boolean;
  resumeAfterPeel: boolean;
  time: number;                   // master clock, seconds
  duration: number;
  lowQuality: boolean;
  showProxies: boolean;
  showStaticObjects: boolean;
  avatarMode: AvatarMode;
  plannerOpen: boolean;
  showCones: boolean;             // PBR only: additive camera view cones
  dragging: boolean;              // a planner camera is being dragged: orbit must not move
  loaded: boolean;
  dummyEnabled: boolean;          // interactive dotted Probe Dummy
  dummyPos: Vec3;
  dummyYawDeg: number;
  dummyPitchDeg: number;
  dummySpeed: number;
  dummyBlocker: string | null;
  povActor: PovActor;             // 'dummy' or subject id
  sceneId: string;
  scenes: SceneMeta[];
  importOpen: boolean;
  infoOpen: boolean;
  eventsOpen: boolean;
  set: (p: Partial<AppState>) => void;
}

const initialScene = (): string => {
  if (typeof window === 'undefined') return 'default';
  return new URLSearchParams(location.search).get('scene') || 'default';
};

export const useApp = create<AppState>((set) => ({
  shell: null, scenarioRaw: null, cams: [], validCams: [], model: null, engineError: null,
  view: 'cctv', camIdx: 0, peeled: false, scanAnalysis: false, playing: false, resumeAfterPeel: false,
  time: 0, duration: 12, lowQuality: false, showProxies: new URLSearchParams(location.search).get('render') === 'boxes', showStaticObjects: false, avatarMode: 'hybrid', plannerOpen: false, showCones: false, dragging: false, loaded: false,
  dummyEnabled: false, dummyPos: [1.42, 0, 1.35], dummyYawDeg: 180, dummyPitchDeg: -6, dummySpeed: 0, dummyBlocker: null, povActor: '',
  sceneId: initialScene(), scenes: [], importOpen: false, infoOpen: false, eventsOpen: false,
  set: (p) => set(p),
}));

(window as unknown as { __app: unknown }).__app = useApp; // test hook for screenshots

export const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * `?render=scan` (default) & `?render=points` draw the real video scan points without fake furniture.
 * `?render=pbr` draws the legacy stylised skin. `?render=boxes` shows shell, proxy boxes and shadows only.
 */
export const renderMode = (): 'scan' | 'pbr' | 'points' | 'boxes' => {
  const r = new URLSearchParams(location.search).get('render');
  if (r === 'pbr') return 'pbr';
  if (r === 'boxes') return 'boxes';
  if (r === 'points') return 'points';
  return 'scan';
};
