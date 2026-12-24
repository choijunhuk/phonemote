import { describe, expect, it } from 'vitest';
import { frameMarks } from '../marks.js';
import { PIN_HEIGHT, standingPin, stepPins, strikePin } from '../pins.js';

describe('the score sheet', () => {
  it('writes strikes, spares and misses', () => {
    expect(frameMarks([10])).toEqual(['X']);
    expect(frameMarks([0, 10])).toEqual(['-', '/']);
    expect(frameMarks([7, 2])).toEqual(['7', '2']);
    expect(frameMarks([10, 10, 10])).toEqual(['X', 'X', 'X']);
    expect(frameMarks([10, 6, 4])).toEqual(['X', '6', '/']);
    expect(frameMarks([9, 1, 10])).toEqual(['9', '/', 'X']);
  });
});

describe('falling pins', () => {
  it('fells exactly the pins that were struck', () => {
    let seed = 1;
    const rng = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pins = [0, 1, 2, 3, 4, 5].map((i) => standingPin((i - 2.5) * 0.5, -17 - (i % 2) * 0.44));
    for (const i of [0, 2, 3]) strikePin(pins[i]!, 0, 0.8, i * 0.05, rng);
    for (let n = 0; n < 240; n++) stepPins(pins, 1 / 60, -20);
    pins.forEach((pin, i) => {
      if ([0, 2, 3].includes(i)) {
        expect(Math.abs(Math.cos(pin.tilt))).toBeLessThan(0.1);
        expect(pin.y).toBeLessThan(PIN_HEIGHT / 3);
      } else {
        expect(pin).toEqual(standingPin(pin.homeX, pin.homeZ));
      }
    });
  });
});
