import { describe, expect, it } from 'vitest';
import { wheelSide, wheelSteer } from '../wheel.js';

const DEG = Math.PI / 180;

/**
 * Built from the phone's side, not from the formula: where its own axes point in
 * the driver's view (right, up, towards the driver), then up read along each.
 */
function held(side: 1 | -1, clockwise: number, tippedBack = 0) {
  // Level: +X points up (side 1) or down, +Y to the left (side 1) or right.
  const turn = (x: number, y: number): [number, number] => {
    const t = clockwise * DEG;
    return [x * Math.cos(t) + y * Math.sin(t), -x * Math.sin(t) + y * Math.cos(t)];
  };
  const [, xUp] = turn(0, side);
  const [, yUp] = turn(-side, 0);
  const lean = tippedBack * DEG;
  return { x: xUp * Math.cos(lean), y: yUp * Math.cos(lean), z: Math.sin(lean) };
}

describe('the phone as a wheel', () => {
  it.each([
    [1, 30],
    [1, -30],
    [-1, 30],
    [-1, -30],
  ] as const)('side %i turned %i degrees steers that way', (side, angle) => {
    const steer = wheelSteer(held(side, angle), side);
    expect(Math.sign(steer)).toBe(Math.sign(angle));
    expect(Math.abs(steer)).toBeGreaterThan(0.25);
    expect(Math.abs(steer)).toBeLessThan(0.7);
  });

  it('has a dead middle, a full lock, and grows in between', () => {
    expect(wheelSteer(held(1, 3), 1)).toBe(0);
    expect(wheelSteer(held(1, 55), 1)).toBeCloseTo(1);
    expect(wheelSteer(held(-1, -80), -1)).toBeCloseTo(-1);
    expect(wheelSteer(held(1, 40), 1)).toBeGreaterThan(wheelSteer(held(1, 20), 1));
    // Soft: half the travel gives less than half the steering.
    expect(wheelSteer(held(1, 29.5), 1)).toBeLessThan(0.5);
  });

  it('reads the same tipped back, and fades out flat on a table', () => {
    expect(wheelSteer(held(1, 30, 60), 1)).toBeCloseTo(wheelSteer(held(1, 30), 1));
    expect(Math.abs(wheelSteer(held(1, 30, 88), 1))).toBeLessThan(0.1);
    expect(wheelSteer({ x: 0, y: 0, z: 1 }, 1)).toBe(0);
  });

  it('notices which way round it is held, and does not flicker at full lock', () => {
    expect(wheelSide(held(-1, 0), 1)).toBe(-1);
    expect(wheelSide(held(1, 0), -1)).toBe(1);
    // Leaning well back, as from a sofa.
    expect(wheelSide(held(-1, 0, 63), 1)).toBe(-1);
    expect(wheelSide(held(-1, 0, 85), 1)).toBe(1);
    expect(wheelSide(held(1, 90), 1)).toBe(1);
    expect(wheelSide({ x: 0, y: 1, z: 0 }, -1)).toBe(-1);
  });
});
