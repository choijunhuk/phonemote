/**
 * How the ten pins fly. Which of them go down is bowlingState's business; this
 * only throws the chosen ones about convincingly. No three, so it can be tested.
 *
 * Metres: x across the lane, y up, z towards the camera (negative is deeper).
 */

export const PIN_HEIGHT = 1.15;
export const PIN_RADIUS = 0.17;
/** Half the deck between the side cushions. */
export const DECK_HALF = 3.2;

export interface PinBody {
  /** The middle of the pin. */
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** 0 upright, a quarter turn lying down, towards `heading`. */
  tilt: number;
  spin: number;
  /** Which way it is falling, radians: 0 is +x, a quarter is +z. */
  heading: number;
  turn: number;
  /** Seconds before the hit reaches it; only meaningful while `struck`. */
  delay: number;
  struck: boolean;
  /** Where it stood. */
  readonly homeX: number;
  readonly homeZ: number;
}

export function standingPin(x: number, z: number): PinBody {
  return { x, y: PIN_HEIGHT / 2, z, vx: 0, vy: 0, vz: 0, tilt: 0, spin: 0, heading: 0, turn: 0, delay: 0, struck: false, homeX: x, homeZ: z };
}

/**
 * Send one pin flying. `fromX` is where the ball's line passed its row, `power`
 * 0..1 the ball's speed.
 */
export function strikePin(pin: PinBody, fromX: number, power: number, delay: number, rng: () => number): void {
  let side = pin.homeX - fromX;
  if (Math.abs(side) < 0.08) side = rng() < 0.5 ? -0.08 : 0.08;
  const angle = Math.atan2(-(0.5 + rng() * 0.7), side * 2.2 + (rng() - 0.5) * 0.9);
  const speed = 1.1 + power * 2.4 + rng() * 1.4;
  pin.struck = true;
  pin.delay = delay;
  pin.heading = angle;
  pin.vx = Math.cos(angle) * speed;
  pin.vz = Math.sin(angle) * speed;
  pin.vy = 1.2 + rng() * (1.8 + power * 3);
  pin.spin = 5 + rng() * 8 + power * 4;
  pin.turn = (rng() - 0.5) * 14;
}

/** One frame. `deckEnd` is the z past which the floor is the pit. Returns how many landed hard. */
export function stepPins(pins: readonly PinBody[], dt: number, deckEnd: number): number {
  let knocks = 0;
  for (const pin of pins) {
    if (!pin.struck) continue;
    if (pin.delay > 0) {
      pin.delay -= dt;
      continue;
    }
    pin.vy -= 16 * dt;
    pin.x += pin.vx * dt;
    pin.y += pin.vy * dt;
    pin.z += pin.vz * dt;
    pin.tilt += pin.spin * dt;
    pin.heading += pin.turn * dt * 0.2;

    if (Math.abs(pin.x) > DECK_HALF) {
      pin.x = Math.sign(pin.x) * DECK_HALF;
      pin.vx *= -0.55;
    }
    const pit = pin.z < deckEnd;
    if (pin.z < deckEnd - 1.3) {
      pin.z = deckEnd - 1.3;
      pin.vz *= -0.2;
    }
    const lie = Math.abs(Math.sin(pin.tilt));
    const floor = (pit ? -1.6 : 0) + PIN_RADIUS * lie + (PIN_HEIGHT / 2) * (1 - lie);
    if (pin.y > floor) continue;
    pin.y = floor;
    if (pin.vy < -1.6) knocks++;
    pin.vy = pin.vy < -1 ? -pin.vy * 0.35 : 0;
    const grip = Math.exp(-4 * dt);
    pin.vx *= grip;
    pin.vz *= grip;
    pin.turn *= grip;
    // On the deck it can only come to rest on its side.
    const rest = (Math.floor(pin.tilt / Math.PI) + 0.5) * Math.PI;
    pin.spin = (pin.spin + (rest - pin.tilt) * 90 * dt) * Math.exp(-9 * dt);
  }
  // ponytail: pins push each other by their middles only; a lying pin can cross
  // another's end. Capsule contacts if anybody can see it from the sofa.
  for (let i = 0; i < pins.length; i++) {
    const a = pins[i]!;
    for (let j = i + 1; j < pins.length; j++) {
      const b = pins[j]!;
      const moveA = a.struck && a.delay <= 0;
      const moveB = b.struck && b.delay <= 0;
      if (!moveA && !moveB) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const apart = Math.hypot(dx, dz);
      if (apart >= PIN_RADIUS * 2 || apart === 0 || Math.abs(a.y - b.y) > PIN_HEIGHT * 0.6) continue;
      const push = (PIN_RADIUS * 2 - apart) / apart / (moveA && moveB ? 2 : 1);
      if (moveA) {
        a.x -= dx * push;
        a.z -= dz * push;
      }
      if (moveB) {
        b.x += dx * push;
        b.z += dz * push;
      }
      if (moveA && moveB) {
        [a.vx, b.vx] = [b.vx * 0.8 + a.vx * 0.2, a.vx * 0.8 + b.vx * 0.2];
        [a.vz, b.vz] = [b.vz * 0.8 + a.vz * 0.2, a.vz * 0.8 + b.vz * 0.2];
      }
    }
  }
  return knocks;
}
