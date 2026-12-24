import { TRACKS } from './tracks.js';
import type { TrackDef, TrackKey, TrackPoint } from './types.js';

/**
 * The centre line as something to drive on and to draw: a closed centripetal
 * Catmull-Rom through the points (no cusps however unevenly they are spaced),
 * resampled about every metre.
 */

export interface Sample {
  /** Fraction of the lap, 0 at the start line. */
  readonly at: number;
  /** Metres from the start line. */
  readonly s: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly width: number;
  /** Radians, uphill positive. */
  readonly pitch: number;
  /** Radians, positive raises the left edge (banked for a right-hander). */
  readonly bank: number;
}

export interface Track {
  readonly def: TrackDef;
  readonly samples: readonly Sample[];
  readonly length: number;
  /** Metres between neighbouring samples. */
  readonly step: number;
}

export interface Location {
  /** Nearest sample, the hint for next time. */
  readonly index: number;
  readonly at: number;
  /** Metres right of the centre line. */
  readonly offset: number;
  readonly y: number;
  readonly heading: number;
  readonly width: number;
  /** False beyond the edge or over a gap. */
  readonly road: boolean;
  readonly gap: boolean;
}

/** How far either side of the hint `locate` looks, in samples. */
const WINDOW = 30;

export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

type Vec = [number, number, number];

function spline(p0: TrackPoint, p1: TrackPoint, p2: TrackPoint, p3: TrackPoint, u: number): Vec {
  const knot = (a: TrackPoint, b: TrackPoint): number =>
    Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)) || 1e-3;
  const t1 = knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const t = t1 + (t2 - t1) * u;
  const mix = (a: Vec, b: Vec, ta: number, tb: number): Vec => {
    const w = (t - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
  };
  const v = (p: TrackPoint): Vec => [p.x, p.y, p.z];
  const a1 = mix(v(p0), v(p1), 0, t1);
  const a2 = mix(v(p1), v(p2), t1, t2);
  const a3 = mix(v(p2), v(p3), t2, t3);
  return mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2);
}

export function buildTrack(def: TrackDef): Track {
  const n = def.points.length;
  const point = (i: number): TrackPoint => def.points[((i % n) + n) % n] as TrackPoint;
  const dense: { p: Vec; width: number; s: number }[] = [];
  const DIVS = 64;
  let length = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < DIVS; j += 1) {
      const u = j / DIVS;
      const p = spline(point(i - 1), point(i), point(i + 1), point(i + 2), u);
      const last = dense[dense.length - 1];
      if (last) length += Math.hypot(p[0] - last.p[0], p[1] - last.p[1], p[2] - last.p[2]);
      const ease = u * u * (3 - 2 * u);
      const width = point(i).width + (point(i + 1).width - point(i).width) * ease;
      dense.push({ p, width, s: length });
    }
  }
  const first = dense[0] as (typeof dense)[number];
  const end = dense[dense.length - 1] as (typeof dense)[number];
  length += Math.hypot(first.p[0] - end.p[0], first.p[1] - end.p[1], first.p[2] - end.p[2]);
  dense.push({ ...first, s: length });

  const count = Math.round(length);
  const step = length / count;
  let k = 0;
  const even = Array.from({ length: count }, (_, i) => {
    const s = i * step;
    while ((dense[k + 1] as (typeof dense)[number]).s < s) k += 1;
    const a = dense[k] as (typeof dense)[number];
    const b = dense[k + 1] as (typeof dense)[number];
    const w = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
    return {
      s,
      x: a.p[0] + (b.p[0] - a.p[0]) * w,
      y: a.p[1] + (b.p[1] - a.p[1]) * w,
      z: a.p[2] + (b.p[2] - a.p[2]) * w,
      width: a.width + (b.width - a.width) * w,
    };
  });
  const get = (i: number): (typeof even)[number] => even[((i % count) + count) % count] as (typeof even)[number];
  const headings = even.map((_, i) => Math.atan2(get(i + 1).x - get(i - 1).x, get(i + 1).z - get(i - 1).z));
  const headingAt = (i: number): number => headings[((i % count) + count) % count] as number;
  const samples = even.map((p, i): Sample => {
    // Bank from how hard the road turns over the metres around here.
    const turn = wrapAngle(headingAt(i + 8) - headingAt(i - 8)) / (16 * step);
    return {
      ...p,
      at: p.s / length,
      heading: headingAt(i),
      pitch: Math.atan2(get(i + 1).y - get(i - 1).y, 2 * step),
      bank: Math.max(-0.14, Math.min(0.14, -turn * 2)),
    };
  });
  return { def, samples, length, step };
}

const built = new Map<TrackKey, Track>();

export function trackOf(key: TrackKey): Track {
  let track = built.get(key);
  if (!track) built.set(key, (track = buildTrack(TRACKS[key])));
  return track;
}

export function sampleAt(track: Track, index: number): Sample {
  const n = track.samples.length;
  return track.samples[((Math.round(index) % n) + n) % n] as Sample;
}

export function inStretch(at: number, from: number, to: number): boolean {
  return from <= to ? at >= from && at < to : at >= from || at < to;
}

/**
 * Where (x, z) is on the track. `hint` is the index from last time: only its
 * neighbourhood is searched, which is what keeps a flyover or a hairpin's other
 * leg from stealing a kart. Pass -1 to search everywhere.
 */
export function locate(track: Track, x: number, z: number, hint: number): Location {
  const n = track.samples.length;
  const from = hint < 0 ? 0 : hint - WINDOW;
  const to = hint < 0 ? n - 1 : hint + WINDOW;
  let index = 0;
  let best = Infinity;
  for (let i = from; i <= to; i += 1) {
    const j = ((i % n) + n) % n;
    const p = track.samples[j] as Sample;
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < best) {
      best = d;
      index = j;
    }
  }
  const p = sampleAt(track, index);
  const sin = Math.sin(p.heading);
  const cos = Math.cos(p.heading);
  const along = Math.max(-1, Math.min(1, ((x - p.x) * sin + (z - p.z) * cos) / track.step));
  const next = sampleAt(track, index + (along >= 0 ? 1 : -1));
  const at = (((p.s + along * track.step) / track.length) % 1 + 1) % 1;
  const offset = -(x - p.x) * cos + (z - p.z) * sin;
  const gap = track.def.gaps.some((g) => inStretch(at, g.from, g.to));
  return {
    index,
    at,
    offset,
    y: p.y + (next.y - p.y) * Math.abs(along),
    heading: p.heading,
    width: p.width,
    road: !gap && Math.abs(offset) <= p.width / 2,
    gap,
  };
}
