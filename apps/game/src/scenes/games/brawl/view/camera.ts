/**
 * Where the camera stands, as arithmetic.
 *
 * It has to keep four people in view who are doing their best to leave it, and
 * it must not make anybody seasick doing so. So it frames the box around
 * everybody who matters, leans towards the stage so the way home is always in
 * the picture, and moves with a lag that is quicker going out than coming in.
 */

export interface Shot {
  x: number;
  y: number;
  distance: number;
}

export interface Subject {
  readonly x: number;
  readonly y: number;
}

/** Vertical field of view, degrees. Narrow, like a toy photographed up close. */
export const FOV = 30;
const HALF = Math.tan((FOV * Math.PI) / 360);

const MARGIN_X = 4.2;
const MARGIN_UP = 3.4;
/** More below: the damage cards cover the bottom of the screen. */
const MARGIN_DOWN = 4;
const NEAREST = 21;
const FARTHEST = 35;

export function frame(subjects: readonly Subject[], aspect: number): Shot {
  if (subjects.length === 0) return { x: 0, y: 2.6, distance: 25 };
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  for (const { x, y } of subjects) {
    // Somebody about to be knocked out should leave the picture, not drag it.
    const px = Math.max(-12.5, Math.min(12.5, x));
    const py = Math.max(-4.5, Math.min(10, y));
    left = Math.min(left, px);
    right = Math.max(right, px);
    bottom = Math.min(bottom, py);
    top = Math.max(top, py);
  }
  // The phone stays in the picture however high the fight goes: a player in the
  // air needs to see what they are falling towards.
  bottom = Math.min(bottom, 0);
  const width = right - left + MARGIN_X * 2;
  const height = top - bottom + MARGIN_UP + MARGIN_DOWN;
  const distance = Math.max(height / (2 * HALF), width / (2 * HALF * aspect));
  return {
    x: ((left + right) / 2) * 0.82,
    y: (top + MARGIN_UP + bottom - MARGIN_DOWN) / 2 + 0.6,
    distance: Math.min(FARTHEST, Math.max(NEAREST, distance)),
  };
}

/** Move `shot` towards `target`: out fast, in slowly, never a jump. */
export function follow(shot: Shot, target: Shot, dt: number): void {
  const pan = 1 - Math.exp(-4.2 * dt);
  const zoom = 1 - Math.exp(-(target.distance > shot.distance ? 5 : 1.9) * dt);
  shot.x += (target.x - shot.x) * pan;
  shot.y += (target.y - shot.y) * pan;
  shot.distance += (target.distance - shot.distance) * zoom;
}

/**
 * Shaking, by how much has happened lately rather than by event.
 *
 * Trauma adds up and drains, and the offset is its square: small hits barely
 * move the picture and a finishing blow throws it.
 */
export class Shake {
  private trauma = 0;
  private time = 0;

  add(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  update(dt: number): { x: number; y: number; roll: number } {
    this.time += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const size = this.trauma * this.trauma;
    const wave = (rate: number, phase: number): number =>
      Math.sin(this.time * rate + phase) * 0.6 + Math.sin(this.time * rate * 1.73 + phase * 2) * 0.4;
    return { x: wave(61, 0) * size * 0.75, y: wave(71, 1.7) * size * 0.75, roll: wave(47, 4) * size * 0.03 };
  }
}
