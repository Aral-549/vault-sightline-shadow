export type Vec3 = [number, number, number];

export interface Box {
  min: Vec3;
  max: Vec3;
}

export interface Camera {
  id: string;
  position: Vec3;
  yawDeg: number;
  pitchDeg: number;
  rollDeg?: number;
  vFovDeg: number;
  imageW: number;
  imageH: number;
  /** Euclidean metres, inclusive. Default 20. */
  maxRange?: number;
}

export interface FixedProxy extends Box {
  id: string;
}

export interface OrientedProxy {
  id: string;
  pivot: Vec3;
  rotYDeg: number;
  localMin: Vec3;
  localMax: Vec3;
}

export type Proxy = FixedProxy | OrientedProxy;

export type PointStateName = 'SEEN' | 'BLOCKED' | 'INSIDE' | 'OUT_OF_FRAME' | 'OUTSIDE_SHELL';

export interface PointState {
  state: PointStateName;
  blockerId: string | null;
}

export interface Keyframe {
  t: number;
  rotYDeg: number;
  pos?: Vec3;
}

/** Shell occluder after loadScene: shape from the shell. */
export interface ShellOccluder {
  id: string;
  localMin: Vec3;
  localMax: Vec3;
  /** Pivot from the shell. The raw data-file name `pivot` is accepted too. */
  shellPivot?: Vec3;
  pivot?: Vec3;
  keyframes?: Keyframe[];
}

/** Scenario occluder: motion. */
export interface ScenarioOccluder {
  id: string;
  pivot?: Vec3;
  interpolation?: string;
  keyframes: Keyframe[];
}

export interface ScaleRef {
  factorApplied: number;
  basis: string;
  [k: string]: unknown;
}

export interface Scene {
  shell: Box;
  proxies: FixedProxy[];
  occluders: ShellOccluder[];
  cameras: Camera[];
  floorRect?: FloorRect;
  /** Raw walkableFloor.outer, kept so coverage can raise FLOOR_NOT_RECT. */
  floorOuter?: number[][];
  holes: number[][];
  scaleRef?: ScaleRef | null;
  scale?: number;
}

export interface FloorRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface SubjectFrame {
  t: number;
  floorPos: Vec3;
  handsWorld: Vec3[];
  headWorld?: Vec3;
  torsoWorld?: Vec3;
  [k: string]: unknown;
}

export interface ScenarioSubject {
  id: string;
  label?: string;
  motionClipFile?: string;
  frames: SubjectFrame[];
}

export interface TrackedObjectFrame {
  t: number;
  pos: Vec3;
  size: Vec3;
  yawDeg?: number;
  heldBySubjectId?: string | null;
}

export interface TrackedObjectClusterGeometry {
  kind: 'cluster';
  pointsRel: number[];
}

export interface TrackedObject {
  id: string;
  category: string;
  label?: string;
  staticInScan?: boolean;
  geometry?: TrackedObjectClusterGeometry;
  frames: TrackedObjectFrame[];
}

export interface Scenario {
  hz?: number;
  scaleRef?: ScaleRef | null;
  handsOrder?: string[];
  occluders: ScenarioOccluder[];
  subjects: ScenarioSubject[];
  trackedObjects?: TrackedObject[];
}
