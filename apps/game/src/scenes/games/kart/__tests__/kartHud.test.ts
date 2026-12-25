import { describe, expect, it } from 'vitest';
import { formatRaceTime, outline, placeLabel, shownSpeed, viewports } from '../hud.js';
import { TICK_HZ } from '../types.js';

describe('split screen', () => {
  it.each([1, 2, 3, 4])('gives %i people rectangles that do not overlap', (count) => {
    const rects = viewports(count);
    expect(rects).toHaveLength(count);
    for (const [i, a] of rects.entries()) {
      expect(a.x + a.w).toBeLessThanOrEqual(1);
      expect(a.y + a.h).toBeLessThanOrEqual(1);
      for (const b of rects.slice(i + 1)) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart).toBe(true);
      }
    }
  });

  it('halves for two and quarters for three', () => {
    expect(viewports(2)[1]).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(viewports(3)[2]).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 });
    expect(viewports(0)).toEqual(viewports(1));
  });
});

describe('labels', () => {
  it('names places and tells the time to the hundredth', () => {
    expect(placeLabel(1)).toBe('1등');
    expect(formatRaceTime(0)).toBe('0:00.00');
    expect(formatRaceTime(83 * TICK_HZ + 30)).toBe('1:23.50');
    expect(formatRaceTime(59.999 * TICK_HZ)).toBe('1:00.00');
    expect(shownSpeed(-20)).toBe(120);
  });
});

describe('track outline', () => {
  it('closes a curve inside a square box', () => {
    const shape = outline([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 4 }], 0.1);
    expect(shape.path.startsWith('M0 0C')).toBe(true);
    expect(shape.path.endsWith('0 0Z')).toBe(true);
    expect(shape.viewBox).toBe('-1 -4 12 12');
    expect(outline([]).path).toBe('');
  });
});
