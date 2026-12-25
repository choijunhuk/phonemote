import { describe, expect, it } from 'vitest';
import { Spring } from '../view/camera.js';

/** The two springs in use: a brawler's squash and a kart's body. */
const SPRINGS = [
  [420, 20, 6],
  [190, 15, 2.6],
] as const;

describe('a spring', () => {
  it.each(SPRINGS)('of stiffness %i comes to rest at any frame rate', (stiffness, damping, kick) => {
    for (const fps of [144, 60, 30, 15, 10, 5, 1]) {
      const spring = new Spring(stiffness, damping);
      spring.kick(kick);
      let furthest = 0;
      for (let t = 0; t < 4; t += 1 / fps) furthest = Math.max(furthest, Math.abs(spring.update(1 / fps)));
      expect(furthest, `${fps} fps`).toBeLessThan(0.5);
      expect(Math.abs(spring.at), `${fps} fps`).toBeLessThan(0.001);
    }
  });

  it('is pushed out by a kick', () => {
    const spring = new Spring(420, 20);
    spring.kick(6);
    expect(spring.update(1 / 60)).toBeGreaterThan(0.05);
  });
});
