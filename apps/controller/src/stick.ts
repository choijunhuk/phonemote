/**
 * The touch maths of the action pad, kept free of the DOM so it can be tested.
 */

/** CSS px of thumb travel for full deflection. */
export const STICK_RADIUS = 60;
/** Share of the radius a resting thumb may wander without moving anything. */
export const STICK_DEAD_ZONE = 0.12;

const TAP_MAX_MS = 200;
const TAP_MAX_TRAVEL = 14;

export interface StickValue {
  readonly x: number;
  readonly y: number;
}

/**
 * The stick for a thumb `dx`, `dy` screen pixels from where it landed. Screen y
 * grows downwards; the stick's y is positive up. The range outside the dead
 * zone is rescaled, so output starts at 0 and still reaches 1.
 */
export function stickValue(
  dx: number,
  dy: number,
  radius = STICK_RADIUS,
  deadZone = STICK_DEAD_ZONE,
): StickValue {
  const distance = Math.hypot(dx, dy);
  const amount = Math.min(1, distance / radius);
  if (amount <= deadZone) return { x: 0, y: 0 };
  const scale = (amount - deadZone) / (1 - deadZone) / distance;
  // Subtracted rather than negated, so a level thumb reads 0 and never -0.
  return { x: dx * scale, y: (0 - dy) * scale };
}

/** A touch that was short and stayed put; `travel` is the furthest it ever got. */
export function isTap(durationMs: number, travel: number): boolean {
  return durationMs < TAP_MAX_MS && travel < TAP_MAX_TRAVEL;
}
