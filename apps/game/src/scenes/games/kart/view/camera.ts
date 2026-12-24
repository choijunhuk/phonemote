import { wrapAngle } from '../track.js';

/**
 * The chase camera, as arithmetic.
 *
 * It follows where the kart is going, not where its nose points, so a drift
 * shows the kart's flank and a spin does not take the picture round with it.
 */

export interface Chase {
  x: number;
  y: number;
  z: number;
  /** Where it is looking, as a heading. */
  heading: number;
  fov: number;
  ready: boolean;
}

export interface Followed {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly vx: number;
  readonly vz: number;
  readonly speed: number;
  readonly boost: number;
  readonly spin: number;
}

export const BACK = 6.6;
export const UP = 3.3;
/** Looks at a point this far ahead of the kart and this high. */
export const AHEAD = 5.5;
export const EYE_LINE = 1.15;

/** The angle that shows the same width of road in a narrow window. */
export function fovFor(aspect: number): number {
  return aspect >= 1.5 ? 62 : Math.min(84, 62 + (1.5 - aspect) * 26);
}

export function createChase(): Chase {
  return { x: 0, y: 0, z: 0, heading: 0, fov: 62, ready: false };
}

export function follow(chase: Chase, kart: Followed, aspect: number, dt: number): void {
  const moving = Math.hypot(kart.vx, kart.vz);
  const course = moving > 3 && kart.speed > 0 ? Math.atan2(kart.vx, kart.vz) : kart.heading;
  const wanted = kart.spin > 0 ? chase.heading : course;
  const jumped = Math.hypot(kart.x - chase.x, kart.z - chase.z) > 18;
  const fov = fovFor(aspect) + (kart.boost > 0 ? 11 : 0) + Math.min(5, moving * 0.18);
  if (!chase.ready || jumped) {
    Object.assign(chase, { x: kart.x, y: kart.y, z: kart.z, heading: kart.heading, fov, ready: true });
    return;
  }
  const ease = (rate: number): number => 1 - Math.exp(-rate * dt);
  chase.heading += wrapAngle(wanted - chase.heading) * ease(5.2);
  // Tight over the ground, loose in height: a jump should be seen to happen.
  chase.x += (kart.x - chase.x) * ease(26);
  chase.z += (kart.z - chase.z) * ease(26);
  chase.y += (kart.y - chase.y) * ease(7);
  chase.fov += (fov - chase.fov) * ease(kart.boost > 0 ? 7 : 3);
}
