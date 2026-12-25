/**
 * What the parts of the brawl agree on.
 *
 * The rules (rules.ts, select.ts, bot.ts) are pure and know nothing of Phaser,
 * three.js or the DOM. The view, the HUD and the audio read this state and the
 * events a tick returned, and never write to it. The scene (../Brawl.ts) is the
 * only place that holds all of them.
 *
 * World units are metres on a toy scale: x right, y up, the main platform's top
 * at y = 0. The fight is flat; z is the view's business alone.
 */

export const TICK_HZ = 60;
export const TICK_S = 1 / TICK_HZ;

export const FIGHTER_KEYS = [
  'bolt', 'mochi', 'pepper', 'anchor', 'prickle', 'scoop', 'waddle', 'rex', 'ginger', 'carton',
] as const;
export type FighterKey = (typeof FIGHTER_KEYS)[number];

/** What differs between them. Every fighter has the same controls. */
export interface FighterSpec {
  readonly key: FighterKey;
  readonly name: string;
  /** One line for the select screen. */
  readonly blurb: string;
  /** 1 to 5, for the select screen's bars. */
  readonly bars: { readonly speed: number; readonly power: number; readonly weight: number };
  /** Heavier flies less far. 100 is the middle. */
  readonly weight: number;
  readonly runSpeed: number;
  readonly airSpeed: number;
  readonly jumpSpeed: number;
  /** Multiplies gravity: a floaty fighter is below 1. */
  readonly fall: number;
  /** Body size, metres: a box standing on (x, y). */
  readonly width: number;
  readonly height: number;
  /** Multiplies every hit's damage and launch. */
  readonly power: number;
  /** Multiplies hitbox reach. */
  readonly reach: number;
}

/** A solid with a flat top. `solid: false` is jumped through from below. */
export interface Platform {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly solid: boolean;
}

export interface Stage {
  readonly platforms: readonly Platform[];
  /** Crossing any of these is a KO. */
  readonly blast: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
}

/** One player's controls for one tick. Edges are true for exactly one tick. */
export interface PadInput {
  /** -1..1, right positive. */
  readonly x: number;
  /** -1..1, up positive. */
  readonly y: number;
  readonly attack: boolean;
  readonly jump: boolean;
  /** Smash button level: held charges, letting go releases. */
  readonly smash: boolean;
  /** Shield button level. */
  readonly shield: boolean;
  /**
   * How hard the phone was swung this tick, 0..1, or null for no swing.
   *
   * With the smash button held it releases the charge with a bonus. With it up
   * (the one-handed Wii style) a soft swing is an attack and a hard one a smash.
   */
  readonly swing: number | null;
}

export const NO_INPUT: PadInput = {
  x: 0,
  y: 0,
  attack: false,
  jump: false,
  smash: false,
  shield: false,
  swing: null,
};

export type MoveKey =
  | 'jab'
  | 'side'
  | 'up'
  | 'down'
  | 'air'
  | 'airUp'
  | 'airDown'
  | 'smashSide'
  | 'smashUp'
  | 'smashDown'
  /** The smash button in the air: one leap per airtime, towards the stick. */
  | 'recovery';

/** Which animation family the view plays. */
export type Action =
  | 'idle'
  | 'run'
  | 'jump'
  | 'fall'
  | 'land'
  | 'attack'
  | 'charge'
  | 'shield'
  /** Shield broken: helpless for a while. */
  | 'dizzy'
  /** Flinching from a light hit. */
  | 'hurt'
  /** Launched, spinning, not yet in control. */
  | 'tumble'
  | 'ledge'
  /** Knocked out and waiting to come back. */
  | 'gone'
  /** Out of stocks. */
  | 'out';

export interface Fighter {
  /** Session player id for a person; negative for a CPU. */
  readonly id: number;
  /** 0..3: order of the HUD cards and the starting spots. */
  readonly seat: number;
  readonly key: FighterKey;
  readonly cpu: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  grounded: boolean;
  action: Action;
  /** Ticks since `action` (or `move`) began. */
  actionTick: number;
  move: MoveKey | null;
  /** 0..1 through startup, active and recovery of `move`; 0 outside one. */
  moveProgress: number;
  /** Which part of `move` this tick is. */
  movePhase: 'startup' | 'active' | 'recovery' | null;
  /** 0..1 smash charge. */
  charge: number;
  /** Percent, like the genre: more means flying further. */
  damage: number;
  stocks: number;
  /** 0..1. */
  shield: number;
  /** Ticks left frozen by a hit just given or taken. */
  hitstop: number;
  /** Ticks left without control after being launched. */
  hitstun: number;
  /** Ticks left of being untouchable (respawn, ledge). */
  invulnerable: number;
  jumpsLeft: number;
  recoveryLeft: boolean;
  /** Ticks until respawn while `gone`. */
  respawnIn: number;
  /** Practice shows these. */
  lastLaunch: number;
  kos: number;
  falls: number;
  damageDealt: number;
  /** Place in the final order, 1 first; 0 while undecided. */
  place: number;
}

export type BrawlPhase = 'countdown' | 'fight' | 'finish' | 'over';

export interface BrawlConfig {
  readonly mode: 'versus' | 'solo' | 'practice';
  readonly seed: number;
  /** Ignored in practice, where nobody runs out. */
  readonly stocks: number;
  /** Ticks of fighting before the most stocks wins. Ignored in practice. */
  readonly timeLimit: number;
  readonly entrants: ReadonlyArray<{
    readonly id: number;
    readonly key: FighterKey;
    readonly cpu: boolean;
  }>;
}

export interface BrawlState {
  readonly config: BrawlConfig;
  readonly stage: Stage;
  phase: BrawlPhase;
  /** Ticks since the phase began. */
  phaseTick: number;
  tick: number;
  /** Ticks of fighting left. */
  timeLeft: number;
  readonly fighters: Fighter[];
}

/** Things that happened during a tick, for the view, the HUD, sound and haptics. */
export type BrawlEvent =
  | { readonly kind: 'count'; readonly value: 3 | 2 | 1 }
  | { readonly kind: 'go' }
  | { readonly kind: 'jump'; readonly id: number; readonly air: boolean }
  | { readonly kind: 'land'; readonly id: number; readonly speed: number }
  | { readonly kind: 'swing'; readonly id: number; readonly move: MoveKey; readonly charge: number }
  | { readonly kind: 'chargeStart'; readonly id: number }
  | {
      readonly kind: 'hit';
      readonly by: number;
      readonly id: number;
      readonly move: MoveKey;
      readonly x: number;
      readonly y: number;
      readonly damage: number;
      /** Launch speed, m/s, and direction, radians from +x. */
      readonly launch: number;
      readonly angle: number;
      /** 0..1, how big this should look and sound. */
      readonly weight: number;
      /** This launch will carry them out of the stage unless they save themselves. */
      readonly lethal: boolean;
    }
  | { readonly kind: 'shieldHit'; readonly by: number; readonly id: number; readonly x: number; readonly y: number }
  | { readonly kind: 'shieldBreak'; readonly id: number }
  | { readonly kind: 'ledge'; readonly id: number }
  | {
      readonly kind: 'ko';
      readonly id: number;
      /** Who gets the credit; null for walking off alone. */
      readonly by: number | null;
      readonly side: 'left' | 'right' | 'top' | 'bottom';
      readonly x: number;
      readonly y: number;
      readonly stocksLeft: number;
    }
  | { readonly kind: 'respawn'; readonly id: number }
  | { readonly kind: 'finish'; readonly winner: number | null }
  | { readonly kind: 'over' };

/** The select screens lay the toys out in two rows. */
export const ROW = FIGHTER_KEYS.length / 2;

/** How many toys along a stick asks to move: one across, or a row up or down. */
export function pickStep(x: number, y: number): number {
  if (Math.max(Math.abs(x), Math.abs(y)) <= 0.5) return 0;
  return Math.abs(x) >= Math.abs(y) ? Math.sign(x) : -Math.sign(y) * ROW;
}

/** The select screen, before a fight. */
export interface SelectSlot {
  readonly id: number;
  readonly seat: number;
  readonly cpu: boolean;
  /** Which fighter the cursor is on. */
  cursor: FighterKey;
  ready: boolean;
}

export interface SelectState {
  readonly mode: BrawlConfig['mode'];
  readonly slots: SelectSlot[];
  /** Ticks until the fight starts once everybody is ready; null before that. */
  startIn: number | null;
}

/** Who a seat belongs to, for anything that draws a name or a colour. */
export interface SeatInfo {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  readonly present: boolean;
  readonly cpu: boolean;
}
