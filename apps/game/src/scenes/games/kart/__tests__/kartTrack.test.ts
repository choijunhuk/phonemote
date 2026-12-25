import { describe, expect, it } from 'vitest';
import { locate, sampleAt, trackOf, wrapAngle } from '../track.js';
import { TRACK_KEYS } from '../types.js';

describe.each(TRACK_KEYS)('the %s track', (key) => {
  const track = trackOf(key);
  const { samples, length } = track;

  it('is the advertised size', () => {
    const [min, max, narrow, wide] = key === 'desk' ? [600, 700, 12, 14] : [700, 800, 10, 12];
    expect(length).toBeGreaterThan(min);
    expect(length).toBeLessThan(max);
    for (const s of samples) {
      expect(s.width).toBeGreaterThanOrEqual(narrow - 0.01);
      expect(s.width).toBeLessThanOrEqual(wide + 0.01);
    }
  });

  it('is smooth: even spacing, no kinks, no width or height jumps', () => {
    samples.forEach((a, i) => {
      const b = sampleAt(track, i + 1);
      expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(1.2);
      // A radius of at least half the widest road plus room, so the mesh never folds.
      expect(Math.abs(wrapAngle(b.heading - a.heading))).toBeLessThan(1 / 8);
      expect(Math.abs(b.width - a.width)).toBeLessThan(0.3);
      expect(Math.abs(b.y - a.y)).toBeLessThan(0.3);
      expect(Math.abs(b.bank - a.bank)).toBeLessThan(0.05);
    });
  });

  it('never runs into itself at the same height', () => {
    // One expectation for all pairs: there are enough of them to run out of time.
    let gap = Infinity;
    for (const a of samples) {
      for (const b of samples) {
        const along = Math.abs(a.s - b.s);
        if (Math.min(along, length - along) < 45 || Math.abs(a.y - b.y) >= 6) continue;
        gap = Math.min(gap, Math.hypot(a.x - b.x, a.z - b.z) - (a.width + b.width) / 2);
      }
    }
    expect(gap).toBeGreaterThan(1);
  });

  it('starts on a long straight', () => {
    const start = samples[0]!.heading;
    const straight = samples.filter((_, i) => {
      const s = i * track.step;
      return (s < 25 || s > length - 40) && Math.abs(wrapAngle(sampleAt(track, i).heading - start)) < 0.2;
    });
    expect(straight.length * track.step).toBeGreaterThanOrEqual(60);
  });

  it('is located on, to the side of, and off', () => {
    for (let i = 0; i < samples.length; i += 7) {
      const s = samples[i]!;
      const right = 3;
      const at = locate(track, s.x - Math.cos(s.heading) * right, s.z + Math.sin(s.heading) * right, i);
      expect(at.offset).toBeCloseTo(right, 0);
      expect(at.y).toBeCloseTo(s.y, 0);
      expect(at.road).toBe(!at.gap);
      expect(locate(track, s.x - Math.cos(s.heading) * 8, s.z + Math.sin(s.heading) * 8, i).road).toBe(false);
    }
    for (const gap of track.def.gaps) {
      const s = sampleAt(track, (((gap.from + gap.to) / 2) * length) / track.step);
      expect(locate(track, s.x, s.z, -1)).toMatchObject({ road: false, gap: true });
    }
  });
});

describe('features', () => {
  it('has a climb on the desk and a flyover at night that the hint keeps apart', () => {
    const desk = trackOf('desk').samples.map((s) => s.y);
    expect(Math.max(...desk) - Math.min(...desk)).toBeGreaterThanOrEqual(6);
    const night = trackOf('night');
    let crossings = 0;
    for (const [i, a] of night.samples.entries()) {
      for (const [j, b] of night.samples.entries()) {
        if (j <= i + 45 || Math.hypot(a.x - b.x, a.z - b.z) > 0.6 || Math.abs(a.y - b.y) < 6) continue;
        crossings += 1;
        expect(locate(night, a.x, a.z, i).y).toBeCloseTo(a.y, 0);
        expect(locate(night, b.x, b.z, j).y).toBeCloseTo(b.y, 0);
      }
    }
    expect(crossings).toBeGreaterThan(0);
  });
});
