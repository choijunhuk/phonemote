import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sampleAt, type Sample, type Track } from '../track.js';

/**
 * Building blocks for the course: many painted shapes melted into one mesh, and
 * strips swept along the track.
 *
 * With four people on one screen everything is drawn four times, so what counts
 * is the number of draw calls. The scenery keeps its colours in the vertices and
 * is melted into a few big tiles: few enough to be cheap to draw, and small
 * enough that what is behind the camera is not worked out at all.
 */

const tint = new Color();

/** Metres above the road at a point `offset` right of the centre line. */
export function bankLift(sample: Sample, offset: number): number {
  return -offset * Math.tan(sample.bank);
}

export function pointOn(sample: Sample, offset: number, up: number, out = new Vector3()): Vector3 {
  return out.set(
    sample.x - Math.cos(sample.heading) * offset,
    sample.y + bankLift(sample, offset) + up,
    sample.z + Math.sin(sample.heading) * offset,
  );
}

/** Collects painted shapes; `build()` melts them into one geometry. */
export class Pile {
  private readonly pieces: BufferGeometry[] = [];
  private readonly matrix = new Matrix4();

  add(
    geometry: BufferGeometry,
    color: string,
    at: readonly [number, number, number] = [0, 0, 0],
    turn: readonly [number, number, number] = [0, 0, 0],
    scale: readonly [number, number, number] | number = 1,
  ): this {
    const size = typeof scale === 'number' ? new Vector3(scale, scale, scale) : new Vector3(...scale);
    this.matrix.compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...turn)), size);
    return this.put(geometry, color, this.matrix);
  }

  put(geometry: BufferGeometry, color: string, matrix: Matrix4): this {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const name of Object.keys(piece.attributes)) {
      if (name !== 'position' && name !== 'normal') piece.deleteAttribute(name);
    }
    piece.applyMatrix4(matrix);
    tint.set(color);
    const count = piece.attributes['position']!.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set([tint.r, tint.g, tint.b], i * 3);
    piece.setAttribute('color', new BufferAttribute(colors, 3));
    this.pieces.push(piece);
    geometry.dispose();
    return this;
  }

  /** Move everything another pile holds in here, as one object placed by `matrix`. */
  take(other: Pile, matrix: Matrix4): this {
    for (const piece of other.pieces) this.pieces.push(piece.applyMatrix4(matrix));
    other.pieces.length = 0;
    return this;
  }

  build(): BufferGeometry {
    const merged = mergeGeometries(this.pieces);
    for (const piece of this.pieces) piece.dispose();
    this.pieces.length = 0;
    return merged ?? new BufferGeometry();
  }

  /** The same, as one geometry for each square of the map that has anything on it. */
  tiles(size: number): BufferGeometry[] {
    const tiles = new Map<string, Pile>();
    const middle = new Vector3();
    for (const piece of this.pieces) {
      piece.computeBoundingBox();
      piece.boundingBox!.getCenter(middle);
      const key = `${Math.floor(middle.x / size)},${Math.floor(middle.z / size)}`;
      let tile = tiles.get(key);
      if (!tile) tiles.set(key, (tile = new Pile()));
      tile.pieces.push(piece);
    }
    this.pieces.length = 0;
    return [...tiles.values()].map((tile) => tile.build());
  }
}

export interface RailPoint {
  readonly offset: number;
  readonly up: number;
  /** Only for strips that are painted by vertex. */
  readonly color?: string;
}

interface SweepOptions {
  /** The cross-section at a sample, listed clockwise as seen by a driver. Null leaves a hole. */
  readonly section: (sample: Sample, index: number) => readonly RailPoint[] | null;
  readonly painted?: boolean;
  /** Metres of road one repeat of the texture covers. */
  readonly repeat?: number;
  /** Samples to run over; the whole lap when left out. */
  readonly from?: number;
  readonly to?: number;
  readonly every?: number;
}

/** Pull a cross-section along the track. */
export function sweep(track: Track, options: SweepOptions): BufferGeometry {
  const { section, painted = false, repeat = 12, from = 0, to = track.samples.length, every = 1 } = options;
  const position: number[] = [];
  const color: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const at = new Vector3();
  let before: number | null = null;
  let width = 0;
  for (let i = from; i <= to; i += every) {
    const sample = sampleAt(track, i);
    const points = section(sample, i);
    if (!points) {
      before = null;
      continue;
    }
    const start = position.length / 3;
    points.forEach((point, j) => {
      pointOn(sample, point.offset, point.up, at);
      position.push(at.x, at.y, at.z);
      uv.push(j / (points.length - 1), (i * track.step) / repeat);
      if (painted) {
        tint.set(point.color ?? '#ffffff');
        color.push(tint.r, tint.g, tint.b);
      }
    });
    if (before !== null && width === points.length) {
      for (let j = 0; j < points.length - 1; j++) {
        const a = before + j;
        const c = start + j;
        index.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }
    before = start;
    width = points.length;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  if (painted) geometry.setAttribute('color', new BufferAttribute(new Float32Array(color), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** A repeatable die, so a course looks the same on every visit. */
export function dice(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
