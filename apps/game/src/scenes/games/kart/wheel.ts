/**
 * The phone held sideways as a steering wheel, screen towards the driver.
 *
 * Phone axes: +X right edge, +Y top edge, +Z out of the screen. `up` is the
 * world's up measured in those axes. `side` says which short edge is on top:
 * +1 the +X edge, -1 the other one.
 *
 * Derivation. Held level, up lies along the phone's x axis: u = (side, 0, 0).
 * Turn the wheel clockwise by t as the driver sees it. The phone rotates
 * clockwise and the world stays, so seen from the phone, up rotates the other
 * way, counterclockwise by t:
 *     u = side * (cos t, sin t)        hence   t = atan2(side * u.y, side * u.x)
 * Clockwise is a right turn, so t is the steering, with the contract's sign.
 *
 * Check with side = +1: the +X edge is on top. Turned clockwise, that edge
 * leans to the right, so true up is now on the phone's +Y side: u.y > 0, t > 0.
 * With side = -1 the +X edge is at the bottom and leans left, up moves to the
 * -Y side: u.y < 0, and side * u.y > 0 again.
 *
 * Tipping the phone back moves length from x and y into z but turns neither, so
 * the angle holds; only near flat, where x and y are all noise, is it faded out.
 */

const DEG = Math.PI / 180;
const DEAD = 4 * DEG;
const LOCK = 55 * DEG;
/** Below this much of `up` in the screen's plane, trust it proportionally less. */
const FLAT = 0.35;
/** How far onto the other short edge before the sides swap. */
const SWAP = 0.5;

export interface Up {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function wheelSteer(up: Up, side: 1 | -1): number {
  const flat = Math.hypot(up.x, up.y);
  if (!(flat > 1e-6)) return 0;
  const angle = Math.atan2(side * up.y, side * up.x);
  const t = Math.min(1, Math.max(0, (Math.abs(angle) - DEAD) / (LOCK - DEAD)));
  // A little soft in the middle, full at the lock.
  return Math.sign(angle) * t * (0.6 + 0.4 * t) * Math.min(1, flat / FLAT);
}

/** Which way round the phone is held; keeps `previous` unless clearly otherwise. */
export function wheelSide(up: Up, previous: 1 | -1): 1 | -1 {
  // Measured in the screen's plane, so a phone leaning far back counts the same.
  const flat = Math.hypot(up.x, up.y);
  return flat > FLAT && (up.x / flat) * previous < -SWAP ? (-previous as 1 | -1) : previous;
}
