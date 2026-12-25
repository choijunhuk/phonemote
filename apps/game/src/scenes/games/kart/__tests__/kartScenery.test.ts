import { BoxGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { Pile } from '../view/build.js';

describe('a pile of scenery', () => {
  const filled = (): Pile => {
    const pile = new Pile();
    for (const [x, z] of [[5, 5], [60, 60], [75, 5], [-5, 5]] as const) pile.add(new BoxGeometry(2, 2, 2), '#ff0000', [x, 0, z]);
    return pile;
  };

  it('is cut into tiles that hold every piece once, each no wider than a tile and a piece', () => {
    const tiles = filled().tiles(70);
    expect(tiles.map((tile) => tile.attributes['position']!.count).sort((a, b) => a - b)).toEqual([36, 36, 72]);
    for (const tile of tiles) {
      tile.computeBoundingBox();
      const { min, max } = tile.boundingBox!;
      expect(Math.max(max.x - min.x, max.z - min.z)).toBeLessThanOrEqual(72);
    }
  });

  it('gives nothing when it is empty', () => {
    expect(new Pile().tiles(70)).toEqual([]);
  });
});
