export type ErrorCode =
  | 'SCALE_MISSING'
  | 'SCALE_INVALID'
  | 'SCALE_MISMATCH'
  | 'SHELL_INVALID'
  | 'CAMERA_INVALID'
  | 'ROLL_UNSUPPORTED'
  | 'CAMERA_DUPLICATE_ID'
  | 'PROXY_INVALID'
  | 'OCCLUDER_INVALID'
  | 'POINT_INVALID'
  | 'SUBJECT_INVALID'
  | 'SAMPLES_INVALID'
  | 'FLOOR_NOT_RECT'
  | 'HOLE_INVALID'
  | 'SUMMARY_INVALID'
  | 'PEEL_CONFIG_INVALID'
  | 'PEEL_EVENT_INVALID'
  | 'CAMERA_OUTSIDE_SHELL'
  | 'CAMERA_INSIDE_OCCLUDER'
  | 'FLOOR_RECT_OUTSIDE_SHELL'
  | 'HEIGHT_OUTSIDE_SHELL'
  | 'GRID_EMPTY'
  | 'PIVOT_OFF_AXIS';

/** Every engine failure. `code` is the contract code. Never turned into "not visible" or "0 %". */
export class EngineError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;
  constructor(code: ErrorCode, message = '', details?: unknown) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'EngineError';
    this.code = code;
    this.details = details;
  }
}

export const isFiniteNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
export const isVec3 = (v: unknown): v is [number, number, number] =>
  Array.isArray(v) && v.length === 3 && v.every(isFiniteNum);
