import { describe, expect, it } from 'vitest';
import { isTap, stickValue, STICK_RADIUS } from '../stick.js';

describe('stickValue', () => {
  it('is centred inside the dead zone', () => {
    expect(stickValue(0, 0)).toEqual({ x: 0, y: 0 });
    expect(stickValue(STICK_RADIUS * 0.12, 0)).toEqual({ x: 0, y: 0 });
  });

  it('rescales so output starts at 0 and reaches 1', () => {
    expect(stickValue(STICK_RADIUS * 0.13, 0).x).toBeCloseTo(0.01 / 0.88);
    expect(stickValue(STICK_RADIUS * 0.56, 0).x).toBeCloseTo(0.5);
    expect(stickValue(STICK_RADIUS, 0)).toEqual({ x: 1, y: 0 });
  });

  it('points up as positive y', () => {
    expect(stickValue(0, -STICK_RADIUS)).toEqual({ x: 0, y: 1 });
    expect(stickValue(0, STICK_RADIUS)).toEqual({ x: 0, y: -1 });
  });

  it('clamps beyond the radius, keeping the direction', () => {
    const value = stickValue(300, -300);
    expect(Math.hypot(value.x, value.y)).toBeCloseTo(1);
    expect(value.x).toBeCloseTo(Math.SQRT1_2);
    expect(value.y).toBeCloseTo(Math.SQRT1_2);
  });
});

describe('isTap', () => {
  it('needs to be both short and still', () => {
    expect(isTap(80, 3)).toBe(true);
    expect(isTap(200, 3)).toBe(false);
    expect(isTap(80, 14)).toBe(false);
  });
});
