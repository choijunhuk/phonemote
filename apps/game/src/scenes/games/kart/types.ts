import type { FighterKey } from '../brawl/types.js';

/**
 * What the parts of the kart race agree on, in the same shape as the brawl's
 * contract (../brawl/types.ts): pure rules, a view that only reads, one scene
 * that holds both.
 *
 * World units are metres on a toy scale, in three.js axes: x and z are the
 * ground, y is up. A heading h faces (sin h, cos h) in (x, z), and the driver's
 * right is (-cos h, sin h), so steering right makes the heading smaller.
 */

export const TICK_HZ = 60;
export const TICK_S = 1 / TICK_HZ;

/** The brawl's four toys, now driving. */
export type DriverKey = FighterKey;

export type TrackKey = 'desk' | 'night';
export const TRACK_KEYS: readonly TrackKey[] = ['desk', 'night'];

export type ItemKey =
  /** A shaken cola can: a burst of speed. */
  | 'cola'
  /** An eraser that slides along the track after whoever is ahead. */
  | 'eraser'
  /** A lump of jelly left behind; whoever drives into it spins. */
  | 'jelly'
  /** A notification that covers the view of everybody ahead for a while. */
  | 'popup'
  /** A soap bubble that takes one hit. */
  | 'bubble'
  /** A magnet that drags its user towards the kart ahead. */
  | 'magnet';
export const ITEM_KEYS: readonly ItemKey[] = ['cola', 'eraser', 'jelly', 'popup', 'bubble', 'magnet'];

/** What differs between the four. */
export interface DriverSpec {
  readonly key: DriverKey;
  /** 1 to 5, for the select screen's bars. */
  readonly bars: { readonly speed: number; readonly accel: number; readonly drift: number };
  readonly topSpeed: number;
  readonly accel: number;
  /** Radians per second at speed. */
  readonly turn: number;
  /** Multiplies how fast a drift fills the gauge. */
  readonly drift: number;
  /** Heavier karts push lighter ones around. */
  readonly weight: number;
}

/** One corner of the centre line. The line is a closed curve through all of them. */
export interface TrackPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Full width of the road here, metres. */
  readonly width: number;
}

/** Positions along the track are fractions of a lap, 0 at the start line. */
export interface TrackDef {
  readonly key: TrackKey;
  readonly name: string;
  readonly blurb: string;
  readonly laps: number;
  readonly points: readonly TrackPoint[];
  /** Boost plates. `side` is -1 (left edge) to 1 (right edge). */
  readonly pads: ReadonlyArray<{ readonly at: number; readonly side: number }>;
  /** A row of item boxes across the road. */
  readonly itemRows: readonly number[];
  /** Kickers that throw a kart into the air; `power` is metres per second up. */
  readonly ramps: ReadonlyArray<{ readonly at: number; readonly power: number }>;
  /** Stretches with no road at all: be in the air, or fall. */
  readonly gaps: ReadonlyArray<{ readonly from: number; readonly to: number }>;
  /** Stretches with no guard rail on one side: drive off and you fall. */
  readonly open: ReadonlyArray<{ readonly from: number; readonly to: number; readonly side: -1 | 1 }>;
}

/** One player's controls for one tick. Edges are true for exactly one tick. */
export interface KartInput {
  /** -1..1, right positive. From a stick, or from the phone held as a wheel. */
  readonly steer: number;
  /** Level. The kart drives by itself; this slows it, then reverses. */
  readonly brake: boolean;
  /** Level. Held in a corner it slides and fills the gauge. */
  readonly drift: boolean;
  /** Edge: spend one stored booster. */
  readonly boost: boolean;
  /** Edge: use the held item. */
  readonly item: boolean;
}

export const NO_KART_INPUT: KartInput = { steer: 0, brake: false, drift: false, boost: false, item: false };

export interface Kart {
  /** Session player id for a person; negative for a CPU. */
  readonly id: number;
  /** 0..5: grid position and colour. */
  readonly seat: number;
  readonly key: DriverKey;
  readonly cpu: boolean;
  x: number;
  y: number;
  z: number;
  /** Where the nose points. While sliding, the kart travels elsewhere. */
  heading: number;
  /** Velocity over the ground, and vertically while airborne. */
  vx: number;
  vy: number;
  vz: number;
  /** Signed forward speed, m/s. */
  speed: number;
  grounded: boolean;
  /** The steering actually applied, eased; the front wheels and the lean follow it. */
  steer: number;
  /** -1 or 1 while sliding that way, else 0. */
  drift: -1 | 0 | 1;
  /** 0..3: spark colour, and how strong the kick is on letting go. */
  driftLevel: 0 | 1 | 2 | 3;
  /** 0..1 towards the next stored booster. */
  gauge: number;
  /** Stored boosters, at most 2. */
  boosters: number;
  /** Ticks of boost left. */
  boost: number;
  item: ItemKey | null;
  /** Ticks left on the item roulette. */
  rolling: number;
  /** Ticks of bubble left. */
  bubble: number;
  /** Ticks of spinning out left. */
  spin: number;
  /** Ticks of notification over this player's view left. */
  popup: number;
  /** Ticks of magnet left, and whom it is pulling towards. */
  magnet: number;
  magnetTarget: number | null;
  /** Ticks left untouchable after a spin or a respawn. */
  safe: number;
  /** Ticks until put back on the road after falling. */
  respawnIn: number;
  /** Fraction of the lap, 0..1. */
  at: number;
  /** Laps finished; -1 before crossing the line for the first time. */
  lap: number;
  /** Laps plus fraction, for ordering. Never moves by driving the line backwards. */
  progress: number;
  wrongWay: boolean;
  /** 1 is the leader. */
  place: number;
  /** Race ticks at the flag, or null while racing. */
  finishedAt: number | null;
  bestLap: number | null;
  lapStartedAt: number;
}

export interface Projectile {
  readonly id: number;
  readonly by: number;
  readonly kind: 'eraser' | 'jelly';
  x: number;
  y: number;
  z: number;
  heading: number;
  target: number | null;
  /** Ticks left to live. */
  life: number;
}

export interface ItemBox {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Ticks until it is back; 0 while it is there. */
  gone: number;
}

export type RacePhase = 'countdown' | 'race' | 'over';

export interface RaceConfig {
  readonly mode: 'versus' | 'solo' | 'practice';
  readonly track: TrackKey;
  readonly seed: number;
  readonly entrants: ReadonlyArray<{ readonly id: number; readonly key: DriverKey; readonly cpu: boolean }>;
}

export interface RaceState {
  readonly config: RaceConfig;
  readonly track: TrackDef;
  phase: RacePhase;
  phaseTick: number;
  /** Ticks since the lights went green. */
  raceTick: number;
  readonly karts: Kart[];
  readonly boxes: ItemBox[];
  readonly projectiles: Projectile[];
  /** Ticks until the race is called: running once a person is home, or every CPU is. */
  closingIn: number | null;
}

export type RaceEvent =
  | { readonly kind: 'count'; readonly value: 3 | 2 | 1 }
  | { readonly kind: 'go' }
  /** Pressed boost right on the green light. */
  | { readonly kind: 'rocketStart'; readonly id: number }
  | { readonly kind: 'driftStart'; readonly id: number }
  | { readonly kind: 'driftLevel'; readonly id: number; readonly level: 1 | 2 | 3 }
  | { readonly kind: 'driftEnd'; readonly id: number; readonly level: 0 | 1 | 2 | 3 }
  | { readonly kind: 'gaugeFull'; readonly id: number; readonly boosters: number }
  | { readonly kind: 'boost'; readonly id: number; readonly from: 'booster' | 'drift' | 'pad' | 'cola' | 'start' }
  | { readonly kind: 'jump'; readonly id: number }
  | { readonly kind: 'land'; readonly id: number; readonly speed: number }
  | { readonly kind: 'wall'; readonly id: number; readonly x: number; readonly y: number; readonly z: number; readonly speed: number }
  | { readonly kind: 'bump'; readonly a: number; readonly b: number; readonly x: number; readonly y: number; readonly z: number; readonly speed: number }
  | { readonly kind: 'box'; readonly id: number; readonly x: number; readonly y: number; readonly z: number }
  | { readonly kind: 'itemReady'; readonly id: number; readonly item: ItemKey }
  | { readonly kind: 'itemUsed'; readonly id: number; readonly item: ItemKey }
  | { readonly kind: 'hit'; readonly id: number; readonly by: number; readonly with: 'eraser' | 'jelly' }
  | { readonly kind: 'blocked'; readonly id: number }
  /** An eraser is close behind this kart. */
  | { readonly kind: 'warned'; readonly id: number }
  | { readonly kind: 'fall'; readonly id: number }
  | { readonly kind: 'respawn'; readonly id: number }
  /** Crossed the line. `final`: the lap that starts here is the last one. */
  | { readonly kind: 'lap'; readonly id: number; readonly lap: number; readonly ticks: number; readonly final: boolean }
  | { readonly kind: 'place'; readonly id: number; readonly from: number; readonly to: number }
  | { readonly kind: 'finish'; readonly id: number; readonly place: number; readonly ticks: number }
  | { readonly kind: 'over' };

/** Before a race: everybody picks a toy, then the first person picks the track. */
export interface KartSelectState {
  readonly mode: RaceConfig['mode'];
  readonly slots: Array<{ readonly id: number; readonly seat: number; readonly cpu: boolean; cursor: DriverKey; ready: boolean }>;
  step: 'driver' | 'track';
  track: TrackKey;
  /** Ticks until the race starts once the track is chosen; null before that. */
  startIn: number | null;
}
