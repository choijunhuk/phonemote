import type { FighterKey } from '../brawl/types.js';

/**
 * Desk Party: up to ten toys on one round tray, a handful of short games in a
 * row, points for each, and a podium.
 *
 * The rules (rules.ts and games/*.ts) are pure: they take the state and
 * everybody's input, change the state, and return what happened. The view reads
 * both and writes to neither. Sixty ticks a second; metres; x right, z towards
 * the camera, y up from the top of the tray.
 */

export const TICK_HZ = 60;
/** A coin blinks for its last ticks. */
export const COIN_BLINK = 90;
export const SEATS = 10;
/** The tray's radius. Every game is played inside it. */
export const TRAY = 10;

/** 'practice' repeats one game with nobody scoring; the rest play a full set. */
export type PartyMode = 'versus' | 'solo' | 'practice';

export const GAME_KEYS = ['tiles', 'bomb', 'sumo', 'coins', 'rope', 'paint'] as const;
export type PartyGameKey = (typeof GAME_KEYS)[number];

export interface PartyInput {
  /** The stick, -1..1; z is positive towards the camera. */
  readonly x: number;
  readonly z: number;
  /** Pressed this tick. */
  readonly jump: boolean;
  /** Pressed this tick, or the phone was swung: a lunge that knocks people back. */
  readonly push: boolean;
}

export const NO_INPUT: PartyInput = { x: 0, z: 0, jump: false, push: false };

export interface Runner {
  readonly id: number;
  readonly seat: number;
  readonly key: FighterKey;
  /**
   * A bot drives it. Turns true when its phone leaves, so the scene asks a bot
   * for the input of every runner with this set, and makes one if it has none.
   */
  cpu: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Radians it faces, 0 along +x, counted towards +z. */
  facing: number;
  grounded: boolean;
  /** Ticks left of being unable to steer: knocked back, or tripped. */
  stun: number;
  /** Ticks left of a lunge, and until the next one. */
  lunge: number;
  cool: number;
  /** Out of this round, and the tick it happened. */
  out: boolean;
  outAt: number | null;
  /** This round's count: coins, painted tiles. Zero in the last-one-standing games. */
  count: number;
  /** 1 is best; 0 until the round is over. */
  place: number;
  /** Points won this round, and over the whole set. */
  won: number;
  total: number;
}

export type TileMood = 'whole' | 'shaking' | 'gone';

export interface Tile {
  readonly x: number;
  readonly z: number;
  mood: TileMood;
  /** Ticks left of shaking. */
  left: number;
}

/** Floor vanishes a moment after it was stepped on. Falling is out. */
export interface TilesState {
  readonly key: 'tiles';
  /**
   * Hexagons, `TILE_SIZE` metres from the middle to a corner, two corners on
   * the z axis. A shaking tile only wears (`left` runs down) while stood on,
   * unless it has started to give way by itself.
   */
  readonly tiles: Tile[];
}

export interface Bomb {
  /** Runner id. */
  holder: number;
  /** Ticks until it goes off, and how many it started with. */
  left: number;
  fuse: number;
  /** Ticks before it can be handed on again. */
  lock: number;
}

/** Touch somebody to hand over the bomb. Holding it when it goes off is out. */
export interface BombState {
  readonly key: 'bomb';
  bombs: Bomb[];
}

/** Knock everybody off a floor that keeps shrinking. */
export interface SumoState {
  readonly key: 'sumo';
  radius: number;
  /** Ticks until the floor steps in to `next`; 0 while no warning is showing. */
  warn?: number;
  next?: number;
}

export interface Coin {
  readonly id: number;
  x: number;
  y: number;
  z: number;
  vy: number;
  /** 1, or 5 for a gold one. */
  readonly worth: number;
  /** Ticks until it is gone. */
  left: number;
}

/** Coins rain. Being knocked over drops some. */
export interface CoinsState {
  readonly key: 'coins';
  coins: Coin[];
}

export interface Bar {
  /** Radians, turning about the middle of the tray. */
  angle: number;
  /** Radians a tick; the sign is the direction. */
  speed: number;
  /** Metres from the middle to its tip: it reaches both ways. */
  readonly length: number;
  /** Metres above the tray. A low one is jumped, a high one is only walked under. */
  readonly height: number;
  /** Ticks left before a new bar can hit; draw it faint. Absent or 0: it bites. */
  ghost?: number;
}

/** Bars sweep round, faster and faster. Jump. */
export interface RopeState {
  readonly key: 'rope';
  bars: Bar[];
  /** Ids still holding their one spare: the first hit only knocks them over. */
  spare?: number[];
}

export interface PaintCell {
  readonly x: number;
  readonly z: number;
  /** Runner id, or 0 for nobody. */
  owner: number;
}

/** Whatever is walked on takes the walker's colour. Most of it wins. */
export interface PaintState {
  readonly key: 'paint';
  /** Squares, `CELL_SIZE` metres on a side. */
  readonly cells: PaintCell[];
}

export type PartyGame = TilesState | BombState | SumoState | CoinsState | RopeState | PaintState;

export const TILE_SIZE = 0.85;
export const CELL_SIZE = 1.25;

export type PartyPhase =
  /** The next game's name and how to play it. */
  | 'intro'
  /** 3, 2, 1. Everybody stands still. */
  | 'count'
  | 'play'
  /** The round is decided; points are handed out. */
  | 'scored'
  /** The podium. */
  | 'over';

export interface PartyState {
  readonly mode: PartyMode;
  phase: PartyPhase;
  /** Ticks since the phase began, and since the round's play began. */
  tick: number;
  clock: number;
  /** Ticks of play left; the last-one-standing games end sooner if decided. */
  left: number;
  /** 0-based. The last round counts double. */
  round: number;
  readonly order: readonly PartyGameKey[];
  game: PartyGame;
  readonly runners: Runner[];
  seed: number;
}

export type PartyEvent =
  | { readonly kind: 'round'; readonly key: PartyGameKey; readonly round: number; readonly last: boolean }
  | { readonly kind: 'count'; readonly n: number }
  | { readonly kind: 'go' }
  | { readonly kind: 'jump'; readonly id: number }
  | { readonly kind: 'land'; readonly id: number; readonly speed: number }
  | { readonly kind: 'lunge'; readonly id: number }
  | { readonly kind: 'bump'; readonly id: number; readonly by: number; readonly x: number; readonly z: number; readonly force: number }
  | { readonly kind: 'out'; readonly id: number; readonly by: number | null }
  | { readonly kind: 'crack'; readonly tile: number }
  | { readonly kind: 'drop'; readonly tile: number }
  | { readonly kind: 'pass'; readonly from: number; readonly to: number }
  | { readonly kind: 'boom'; readonly id: number; readonly x: number; readonly z: number }
  | { readonly kind: 'shrink'; readonly radius: number }
  | { readonly kind: 'coin'; readonly id: number; readonly worth: number; readonly x: number; readonly z: number }
  | { readonly kind: 'spill'; readonly id: number; readonly count: number }
  | { readonly kind: 'whack'; readonly id: number }
  | { readonly kind: 'paint'; readonly id: number; readonly cell: number }
  /** Ten seconds to go. */
  | { readonly kind: 'hurry' }
  | { readonly kind: 'scored' }
  | { readonly kind: 'over' };

export interface PartyConfig {
  readonly mode: PartyMode;
  readonly seed: number;
  /** Rounds in a set; 5 unless told otherwise. */
  readonly rounds?: number;
  /** Practice: the one game to repeat. */
  readonly only?: PartyGameKey;
  readonly entrants: ReadonlyArray<{ readonly id: number; readonly key: FighterKey; readonly cpu: boolean }>;
}

/*
 * What rules.ts exports, and nothing else is needed by the scene:
 *
 *   createParty(config: PartyConfig): PartyState
 *   stepParty(state: PartyState, inputs: ReadonlyMap<number, PartyInput>): PartyEvent[]
 *   skipIntro(state: PartyState): void         // A pressed during 'intro'
 *   leave(state: PartyState, id: number): void // a phone is gone for good
 *
 * and bot.ts:
 *
 *   createPartyBot(id: number, seed: number, level: number): PartyBot   // level 0..1
 *   thinkParty(bot: PartyBot, state: PartyState): PartyInput
 */
