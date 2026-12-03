// The visibility rule lives in engine/ (see engineBridge.ts). This file only keeps the labelled DEMO switch.
export type Seen = 'seen' | 'unseen' | 'unknown';

/**
 * DEMO only, off by default: `?assume=seen` draws every subject as observed and ignores the engine.
 * The UI shows a DEMO line while it is on. Never use it for a result.
 */
export const demoAssumption = (): 'seen' | null =>
  new URLSearchParams(location.search).get('assume') === 'seen' ? 'seen' : null;
