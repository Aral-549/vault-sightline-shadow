import { EngineError, isFiniteNum } from './errors';
import type { Scenario, Scene, ScaleRef } from './types';

const isPresent = (v: unknown): boolean => v !== undefined && v !== null;

function validRef(ref: unknown): ScaleRef {
  const r = ref as Partial<ScaleRef> | undefined;
  if (
    typeof r !== 'object' ||
    r === null ||
    !isFiniteNum(r.factorApplied) ||
    r.factorApplied <= 0 ||
    typeof r.basis !== 'string' ||
    r.basis.trim() === ''
  ) {
    throw new EngineError('SCALE_INVALID', 'scaleRef', ref);
  }
  return r as ScaleRef;
}

/** CON-SCALE. Returns normally when ok, else throws SCALE_MISSING, SCALE_INVALID or SCALE_MISMATCH. */
export function checkScale(
  scene: Pick<Scene, 'scaleRef' | 'scale'>,
  scenario: Pick<Scenario, 'scaleRef'>,
): void {
  const a = scene?.scaleRef;
  const b = scenario?.scaleRef;
  if (!isPresent(a) || !isPresent(b)) {
    throw new EngineError('SCALE_MISSING', !isPresent(a) ? 'scene has no scaleRef' : 'scenario has no scaleRef', { scene: a, scenario: b });
  }
  const sa = validRef(a);
  const sb = validRef(b);
  if (isPresent(scene.scale) && scene.scale !== sa.factorApplied) {
    throw new EngineError('SCALE_INVALID', 'scene.scale differs from scene factorApplied', {
      scale: scene.scale,
      factorApplied: sa.factorApplied,
    });
  }
  if (sa.factorApplied !== sb.factorApplied || sa.basis.trim() !== sb.basis.trim()) {
    throw new EngineError('SCALE_MISMATCH', `${sa.factorApplied}/${sa.basis} vs ${sb.factorApplied}/${sb.basis}`, {
      scene: { factorApplied: sa.factorApplied, basis: sa.basis },
      scenario: { factorApplied: sb.factorApplied, basis: sb.basis },
    });
  }
}
