import { DESK, ROSTER } from './roster.js';
import {
  NO_INPUT,
  TICK_S,
  type BrawlConfig,
  type BrawlEvent,
  type BrawlState,
  type Fighter,
  type FighterSpec,
  type MoveKey,
  type PadInput,
  type Platform,
  type Stage,
} from './types.js';

/**
 * The fight itself: one call, one tick, no clock and no dice.
 *
 * Nothing here is random, so the same config and inputs always give the same
 * fight. What a body remembers between ticks but nobody else needs to see (input
 * buffers, what a swing already hit, who hit it last) lives on `Body`, which is
 * a `Fighter` with more fields, so a state is still one plain object to compare.
 */

const GRAVITY = 34;
const TERMINAL = 17;
const FAST_FALL = 23;
const GROUND_ACCEL = 90;
const SKID = 60;
const AIR_ACCEL = 38;
const AIR_DRAG = 8;
/** Launch speed lost per second: a flat part and a part proportional to speed. */
const LAUNCH_DRAG = 1.5;
const LAUNCH_FLAT = 4;
const TUMBLE_SPEED = 12;
const HITSTUN_PER_MS = 1.15;
const DI_RAD = (14 * Math.PI) / 180;

/** Phones add latency, so a press is remembered and a late jump still counts. */
export const BUFFER_TICKS = 7;
export const COYOTE_TICKS = 5;
const DROP_HOLD = 10;
const DROP_TICKS = 14;

const SLAB = 1;
const LEDGE_INVULNERABLE = 40;
const LEDGE_MAX = 180;
/** Ticks hanging before a stick that was already held does anything. */
const LEDGE_SETTLE = 12;
const LEDGE_COOLDOWN = 30;

const CHARGE_FULL = 60;
const CHARGE_HOLD = 60;
const SMASH_SWING = 0.45;
const STICK = 0.5;

const SHIELD_DRAIN = 1 / 360;
const SHIELD_REFILL = 1 / 600;
const SHIELD_PER_DAMAGE = 1 / 40;
const SHIELD_AFTER_BREAK = 0.4;
export const DIZZY_TICKS = 150;

export const RESPAWN_TICKS = 75;
export const RESPAWN_INVULNERABLE = 120;
const RESPAWN_Y = 7.5;
const CREDIT_TICKS = 300;
export const COUNTDOWN_TICKS = 180;
const PRACTICE_COUNTDOWN = 30;
export const FINISH_TICKS = 130;
const LETHAL_HORIZON = 120;

const STALE_MEMORY = 6;
const STALE_STEP = 0.09;
const STALE_FLOOR = 0.6;

const SPAWN_X = [-5, 5, -2, 2] as const;

/** `x` is metres forward at reach 1; `y` is a fraction of the body's height. */
export interface Hitbox {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

export interface MoveData {
  readonly startup: number;
  readonly active: number;
  readonly recovery: number;
  readonly hitboxes: readonly Hitbox[];
}

interface Move extends MoveData {
  readonly damage: number;
  /** Launch speed, m/s: base plus growth per percent. */
  readonly base: number;
  readonly growth: number;
  /** Degrees up from forward. */
  readonly angle: number;
  readonly hitstop: number;
  /** Launches away from the attacker rather than where they face. */
  readonly away: boolean;
}

function move(
  [startup, active, recovery]: readonly [number, number, number],
  [damage, base, growth, angle, hitstop]: readonly [number, number, number, number, number],
  hitboxes: readonly Hitbox[],
  away = false,
): Move {
  return { startup, active, recovery, damage, base, growth, angle, hitstop, away, hitboxes };
}

/* Smashes list their uncharged damage; charge adds to it in `smashScale`. */
const MOVES: Readonly<Record<MoveKey, Move>> = {
  jab: move([3, 3, 9], [3, 3.2, 0.012, 62, 3], [{ x: 0.75, y: 0.55, r: 0.42 }]),
  side: move([6, 4, 14], [10, 6, 0.193, 38, 7], [{ x: 0.95, y: 0.5, r: 0.52 }]),
  up: move([5, 5, 14], [8, 7, 0.08, 88, 6], [{ x: 0.2, y: 1.15, r: 0.65 }], true),
  down: move([5, 4, 13], [7, 6, 0.11, 22, 5], [{ x: 0.9, y: 0.15, r: 0.48 }]),
  air: move([4, 8, 12], [8, 6, 0.13, 41, 5], [{ x: 0, y: 0.5, r: 0.95 }], true),
  airUp: move([5, 5, 14], [9, 6, 0.08, 84, 6], [{ x: 0.1, y: 1.15, r: 0.68 }], true),
  airDown: move([9, 6, 18], [11, 7, 0.13, -78, 9], [{ x: 0.2, y: -0.05, r: 0.6 }]),
  smashSide: move([8, 5, 26], [14, 8, 0.235, 38, 9], [{ x: 1.15, y: 0.5, r: 0.68 }]),
  smashUp: move([8, 5, 26], [14, 8, 0.233, 86, 9], [{ x: 0.15, y: 1.2, r: 0.82 }], true),
  smashDown: move(
    [8, 5, 26],
    [14, 8, 0.222, 30, 9],
    [
      { x: 0.95, y: 0.2, r: 0.55 },
      { x: -0.95, y: 0.2, r: 0.55 },
    ],
    true,
  ),
  recovery: move([3, 14, 10], [7, 8, 0.1, 80, 5], [{ x: 0.1, y: 0.8, r: 0.75 }], true),
};

export function moveData(key: MoveKey): MoveData {
  return MOVES[key];
}

const SMASHES: ReadonlySet<MoveKey> = new Set<MoveKey>(['smashSide', 'smashUp', 'smashDown']);
const AIR_MOVES: ReadonlySet<MoveKey> = new Set<MoveKey>(['air', 'airUp', 'airDown', 'recovery']);

interface Body extends Fighter {
  bufJump: number;
  bufAttack: number;
  bufSmash: number;
  bufSwing: number;
  swing: number;
  prevSmash: boolean;
  coyote: number;
  drop: number;
  downHeld: number;
  fastFall: boolean;
  /** Used the recovery: may steer but not act until landing. */
  spent: boolean;
  chargeTicks: number;
  moveTick: number;
  /** Ids this swing has already hit. */
  hits: number[];
  stale: MoveKey[];
  ledge: -1 | 0 | 1;
  ledgeTicks: number;
  ledgeUsed: boolean;
  ledgeCooldown: number;
  climb: number;
  dizzy: number;
  /** Directional influence is read when the freeze ends, not when it starts. */
  diPending: boolean;
  lastHitBy: number | null;
  lastHitTick: number;
  outTick: number;
}

function bodies(state: BrawlState): Body[] {
  return state.fighters as Body[];
}

const specOf = (f: Fighter): FighterSpec => ROSTER[f.key];
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const approach = (v: number, target: number, step: number): number =>
  v < target ? Math.min(target, v + step) : Math.max(target, v - step);
const present = (f: Fighter): boolean => f.action !== 'gone' && f.action !== 'out';
const mainOf = (stage: Stage): Platform => stage.platforms[0] as Platform;
const over = (p: Platform, x: number): boolean => Math.abs(x - p.x) <= p.width / 2;

export function createBrawl(config: BrawlConfig): BrawlState {
  const fighters = config.entrants.map((entrant, seat): Body => {
    const x = SPAWN_X[seat % SPAWN_X.length] as number;
    return {
      id: entrant.id,
      seat,
      key: entrant.key,
      cpu: entrant.cpu,
      x,
      y: 0,
      vx: 0,
      vy: 0,
      facing: x > 0 ? -1 : 1,
      grounded: true,
      action: 'idle',
      actionTick: 0,
      move: null,
      moveProgress: 0,
      movePhase: null,
      charge: 0,
      damage: 0,
      stocks: config.stocks,
      shield: 1,
      hitstop: 0,
      hitstun: 0,
      invulnerable: 0,
      jumpsLeft: 2,
      recoveryLeft: true,
      respawnIn: 0,
      lastLaunch: 0,
      kos: 0,
      falls: 0,
      damageDealt: 0,
      place: 0,
      bufJump: 0,
      bufAttack: 0,
      bufSmash: 0,
      bufSwing: 0,
      swing: 0,
      prevSmash: false,
      coyote: 0,
      drop: 0,
      downHeld: 0,
      fastFall: false,
      spent: false,
      chargeTicks: 0,
      moveTick: 0,
      hits: [],
      stale: [],
      ledge: 0,
      ledgeTicks: 0,
      ledgeUsed: false,
      ledgeCooldown: 0,
      climb: 0,
      dizzy: 0,
      diPending: false,
      lastHitBy: null,
      lastHitTick: 0,
      outTick: 0,
    };
  });
  return {
    config,
    stage: DESK,
    phase: 'countdown',
    phaseTick: 0,
    tick: 0,
    timeLeft: config.timeLimit,
    fighters,
  };
}

/** Exactly one 1/60 s tick. Mutates `state` and returns what happened. */
export function stepBrawl(state: BrawlState, inputs: ReadonlyMap<number, PadInput>): BrawlEvent[] {
  const events: BrawlEvent[] = [];
  if (state.phase === 'over') return events;
  state.tick += 1;
  state.phaseTick += 1;

  if (state.phase === 'countdown') {
    const practice = state.config.mode === 'practice';
    const length = practice ? PRACTICE_COUNTDOWN : COUNTDOWN_TICKS;
    if (!practice && state.phaseTick % 60 === 1 && state.phaseTick < length) {
      events.push({ kind: 'count', value: (3 - Math.floor(state.phaseTick / 60)) as 3 | 2 | 1 });
    }
    if (state.phaseTick >= length) {
      enter(state, 'fight');
      events.push({ kind: 'go' });
    }
    return events;
  }

  const fighting = state.phase === 'fight';
  const all = bodies(state);
  for (const f of all) {
    const input = fighting ? (inputs.get(f.id) ?? NO_INPUT) : NO_INPUT;
    stepBody(state, f, input, events);
  }
  pushApart(all);

  if (!fighting) {
    if (state.phaseTick >= FINISH_TICKS) {
      enter(state, 'over');
      events.push({ kind: 'over' });
    }
    return events;
  }

  resolveHits(state, events);
  resolveBlast(state, events);

  if (state.config.mode !== 'practice') {
    state.timeLeft = Math.max(0, state.timeLeft - 1);
    const standing = all.filter((f) => f.action !== 'out').length;
    if (standing <= 1 || state.timeLeft === 0) {
      const winner = rank(all);
      enter(state, 'finish');
      events.push({ kind: 'finish', winner });
    }
  }
  return events;
}

function enter(state: BrawlState, phase: BrawlState['phase']): void {
  state.phase = phase;
  state.phaseTick = 0;
}

/** Damage as it counts at the bell: a toy waiting to come back comes back fresh. */
const carried = (f: Body): number => (f.action === 'gone' ? 0 : f.damage);

/** Stocks, then less damage, then more dealt, then seat; the earlier out, the lower. */
function rank(all: Body[]): number | null {
  const order = [...all].sort(
    (a, b) =>
      b.stocks - a.stocks ||
      (a.stocks > 0 ? carried(a) - carried(b) : b.outTick - a.outTick) ||
      b.damageDealt - a.damageDealt ||
      a.seat - b.seat,
  );
  order.forEach((f, i) => (f.place = i + 1));
  return order[0]?.id ?? null;
}

function setAction(f: Body, action: Fighter['action']): void {
  if (f.action === action) return;
  f.action = action;
  f.actionTick = 0;
}

function endMove(f: Body): void {
  f.move = null;
  f.movePhase = null;
  f.moveProgress = 0;
  f.moveTick = 0;
  f.charge = 0;
  f.chargeTicks = 0;
}

function readButtons(f: Body, input: PadInput): void {
  if (input.jump) f.bufJump = BUFFER_TICKS;
  if (input.attack) f.bufAttack = BUFFER_TICKS;
  if (input.smash && !f.prevSmash) f.bufSmash = BUFFER_TICKS;
  f.prevSmash = input.smash;
  // With the button held or a charge running, a swing belongs to the charge.
  if (input.swing !== null && !input.smash && f.action !== 'charge') {
    f.bufSwing = BUFFER_TICKS;
    f.swing = clamp(input.swing, 0, 1);
  }
}

function stepBody(state: BrawlState, f: Body, input: PadInput, events: BrawlEvent[]): void {
  if (f.action === 'out') return;
  if (f.action === 'gone') {
    f.respawnIn -= 1;
    if (f.respawnIn <= 0) respawn(f, events);
    return;
  }

  readButtons(f, input);
  if (f.hitstop > 0) {
    f.hitstop -= 1;
    return;
  }
  if (f.diPending) influence(f, input);
  f.actionTick += 1;
  if (f.invulnerable > 0) f.invulnerable -= 1;
  if (f.ledgeCooldown > 0) f.ledgeCooldown -= 1;
  if (f.drop > 0) f.drop -= 1;

  if (f.action === 'ledge') hang(state, f, input, events);
  else if (f.hitstun > 0) reel(state, f, events);
  else if (f.action === 'dizzy') stagger(state, f, events);
  else act(state, f, input, events);

  f.bufJump = Math.max(0, f.bufJump - 1);
  f.bufAttack = Math.max(0, f.bufAttack - 1);
  f.bufSmash = Math.max(0, f.bufSmash - 1);
  f.bufSwing = Math.max(0, f.bufSwing - 1);
}

/** The stick bends a launch by up to 14 degrees, across its direction. */
function influence(f: Body, input: PadInput): void {
  f.diPending = false;
  const speed = Math.hypot(f.vx, f.vy);
  if (speed === 0) return;
  const across = clamp((f.vx * input.y - f.vy * input.x) / speed, -1, 1);
  const angle = Math.atan2(f.vy, f.vx) + across * DI_RAD;
  f.vx = Math.cos(angle) * speed;
  f.vy = Math.sin(angle) * speed;
}

interface Flight {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** A launched body: fast, then floaty. Shared with the `lethal` prediction. */
function fly(body: Flight, fall: number): void {
  const speed = Math.hypot(body.vx, body.vy);
  if (speed > 0) {
    const scale = Math.max(0, speed - (LAUNCH_FLAT + LAUNCH_DRAG * speed) * TICK_S) / speed;
    body.vx *= scale;
    body.vy *= scale;
  }
  if (body.vy > -TERMINAL) body.vy = Math.max(-TERMINAL, body.vy - GRAVITY * fall * TICK_S);
  body.x += body.vx * TICK_S;
  body.y += body.vy * TICK_S;
}

function crossed(stage: Stage, x: number, y: number): 'left' | 'right' | 'top' | 'bottom' | null {
  const b = stage.blast;
  if (x < b.left) return 'left';
  if (x > b.right) return 'right';
  if (y > b.top) return 'top';
  if (y < b.bottom) return 'bottom';
  return null;
}

/** Whether this launch leaves the stage before control comes back. */
function willDie(stage: Stage, f: Fighter): boolean {
  const body = { x: f.x, y: f.y, vx: f.vx, vy: f.vy };
  const ticks = Math.min(f.hitstun, LETHAL_HORIZON);
  for (let i = 0; i < ticks; i += 1) {
    const before = body.y;
    fly(body, specOf(f).fall);
    if (crossed(stage, body.x, body.y)) return true;
    if (stage.platforms.some((p) => over(p, body.x) && before >= p.y && body.y <= p.y)) return false;
  }
  return false;
}

function reel(state: BrawlState, f: Body, events: BrawlEvent[]): void {
  if (f.grounded) {
    f.vx = approach(f.vx, 0, SKID * 0.5 * TICK_S);
    move_(state, f, events);
  } else {
    const before = { x: f.x, y: f.y };
    fly(f, specOf(f).fall);
    collide(state, f, before.y, events);
  }
  f.hitstun -= 1;
  if (f.hitstun === 0) setAction(f, f.grounded ? 'idle' : 'fall');
}

function stagger(state: BrawlState, f: Body, events: BrawlEvent[]): void {
  f.vx = approach(f.vx, 0, SKID * TICK_S);
  fallStep(f);
  move_(state, f, events);
  f.dizzy -= 1;
  if (f.dizzy <= 0) {
    f.shield = SHIELD_AFTER_BREAK;
    setAction(f, f.grounded ? 'idle' : 'fall');
  }
}

/** Everything a body in control can do. */
function act(state: BrawlState, f: Body, input: PadInput, events: BrawlEvent[]): void {
  const spec = specOf(f);
  const stickX = Math.abs(input.x) > 0.2 ? clamp(input.x, -1, 1) : 0;

  if (f.action === 'charge') {
    charging(f, input, events);
  } else if (f.move === null) {
    if (f.bufJump > 0) jump(f, stickX, events);
    if (!f.spent) startSomething(f, input, events);
  }

  const busy = f.move !== null || f.action === 'charge';
  const shielding = !busy && f.grounded && input.shield && f.shield > 0;
  if (shielding) f.shield = Math.max(0.001, f.shield - SHIELD_DRAIN);
  else f.shield = Math.min(1, f.shield + SHIELD_REFILL);

  if (f.grounded) {
    const still = busy || shielding;
    const target = still ? 0 : stickX * spec.runSpeed;
    f.vx = approach(f.vx, target, (target === 0 ? SKID : GROUND_ACCEL) * TICK_S);
    if (!still && stickX !== 0) f.facing = stickX > 0 ? 1 : -1;
    f.downHeld = !still && input.y < -0.7 ? f.downHeld + 1 : 0;
    if (f.downHeld >= DROP_HOLD && standingOnThin(state.stage, f)) {
      f.drop = DROP_TICKS;
      f.downHeld = 0;
      f.grounded = false;
      f.jumpsLeft = 1;
      f.vy = -3;
    }
  } else {
    if (f.climb > 0) {
      f.climb -= 1;
      f.vx = f.facing * 4.5;
    } else if (stickX !== 0) {
      const target = stickX * spec.airSpeed;
      // Speed above the fighter's own, from a launch, only bleeds off.
      const faster = Math.abs(f.vx) > spec.airSpeed && f.vx * stickX > 0;
      f.vx = approach(f.vx, target, (faster ? AIR_DRAG : AIR_ACCEL) * TICK_S);
    } else {
      f.vx = approach(f.vx, 0, AIR_DRAG * TICK_S);
    }
    if (f.vy <= 0 && input.y < -0.7 && f.move !== 'airDown') f.fastFall = true;
  }

  fallStep(f);
  move_(state, f, events);
  if (tryLedge(state, f, input, events)) return;
  if (f.move !== null) advanceMove(f);

  if (f.coyote > 0 && !f.grounded) {
    f.coyote -= 1;
    if (f.coyote === 0 && f.jumpsLeft === 2) f.jumpsLeft = 1;
  }

  if (f.move !== null) setAction(f, 'attack');
  else if (f.action === 'charge') return;
  else if (shielding && f.grounded) setAction(f, 'shield');
  else if (!f.grounded) setAction(f, f.vy > 0 ? 'jump' : 'fall');
  else if (f.action === 'land' && f.actionTick < 6 && stickX === 0) return;
  else setAction(f, stickX !== 0 ? 'run' : 'idle');
}

function jump(f: Body, stickX: number, events: BrawlEvent[]): void {
  const spec = specOf(f);
  const fromGround = f.grounded || f.coyote > 0;
  if (!fromGround && f.jumpsLeft <= 0) return;
  f.jumpsLeft = fromGround ? 1 : f.jumpsLeft - 1;
  f.vy = spec.jumpSpeed * (fromGround ? 1 : 0.95);
  if (!fromGround) f.vx = stickX * spec.airSpeed;
  f.grounded = false;
  f.coyote = 0;
  f.climb = 0;
  f.fastFall = false;
  f.bufJump = 0;
  setAction(f, 'jump');
  f.actionTick = 0;
  events.push({ kind: 'jump', id: f.id, air: !fromGround });
}

type Direction = 'up' | 'down' | 'side' | 'none';

function direction(input: PadInput): Direction {
  const ax = Math.abs(input.x);
  const ay = Math.abs(input.y);
  if (ay >= STICK && ay > ax) return input.y > 0 ? 'up' : 'down';
  return ax >= STICK ? 'side' : 'none';
}

function attackFor(f: Body, input: PadInput): MoveKey {
  const d = direction(input);
  if (!f.grounded) return d === 'up' ? 'airUp' : d === 'down' ? 'airDown' : 'air';
  return d === 'none' ? 'jab' : d;
}

function smashFor(input: PadInput): MoveKey {
  const d = direction(input);
  return d === 'up' ? 'smashUp' : d === 'down' ? 'smashDown' : 'smashSide';
}

function startSomething(f: Body, input: PadInput, events: BrawlEvent[]): void {
  if (f.bufSmash > 0) {
    f.bufSmash = 0;
    if (!f.grounded) {
      leap(f, input, events);
    } else {
      f.chargeTicks = 0;
      f.charge = 0;
      setAction(f, 'charge');
      events.push({ kind: 'chargeStart', id: f.id });
    }
  } else if (f.bufSwing > 0) {
    f.bufSwing = 0;
    if (f.swing < SMASH_SWING) startMove(f, attackFor(f, input), input, 0, events);
    else if (f.grounded) startMove(f, smashFor(input), input, f.swing, events);
    else if (direction(input) === 'up') leap(f, input, events);
    else startMove(f, attackFor(f, input), input, 0, events);
  } else if (f.bufAttack > 0) {
    f.bufAttack = 0;
    startMove(f, attackFor(f, input), input, 0, events);
  }
}

function charging(f: Body, input: PadInput, events: BrawlEvent[]): void {
  if (Math.abs(input.x) >= STICK) f.facing = input.x > 0 ? 1 : -1;
  f.chargeTicks += 1;
  f.charge = Math.min(1, f.chargeTicks / CHARGE_FULL);
  let power: number | null = null;
  // A swing always beats just letting go.
  if (input.swing !== null) power = Math.min(1, f.charge + 0.35 + 0.45 * clamp(input.swing, 0, 1));
  else if (!input.smash || f.chargeTicks >= CHARGE_FULL + CHARGE_HOLD) power = f.charge;
  if (power !== null) startMove(f, smashFor(input), input, power, events);
}

function startMove(f: Body, key: MoveKey, input: PadInput, charge: number, events: BrawlEvent[]): void {
  if (key === 'recovery' && !f.recoveryLeft) return;
  endMove(f);
  if (Math.abs(input.x) >= STICK) f.facing = input.x > 0 ? 1 : -1;
  f.move = key;
  f.movePhase = 'startup';
  f.charge = charge;
  f.hits = [];
  f.invulnerable = 0;
  setAction(f, 'attack');
  f.actionTick = 0;
  events.push({ kind: 'swing', id: f.id, move: key, charge });
}

/** The recovery: one strong leap per airtime, towards the stick. */
function leap(f: Body, input: PadInput, events: BrawlEvent[]): void {
  if (!f.recoveryLeft) return;
  const length = Math.hypot(input.x, input.y);
  const dx = length < 0.3 ? 0 : input.x / length;
  const dy = length < 0.3 ? 1 : input.y / length;
  startMove(f, 'recovery', input, 0, events);
  const speed = specOf(f).jumpSpeed * 1.3;
  f.vx = dx * speed * 0.8;
  f.vy = Math.max(dy, 0.45) * speed;
  f.recoveryLeft = false;
  f.fastFall = false;
  f.climb = 0;
  f.coyote = 0;
}

function advanceMove(f: Body): void {
  const data = MOVES[f.move as MoveKey];
  const total = data.startup + data.active + data.recovery;
  f.moveTick += 1;
  if (f.moveTick > total) {
    if (f.move === 'recovery') {
      f.spent = true;
      f.jumpsLeft = 0;
    }
    endMove(f);
    return;
  }
  f.moveProgress = f.moveTick / total;
  f.movePhase =
    f.moveTick <= data.startup ? 'startup' : f.moveTick <= data.startup + data.active ? 'active' : 'recovery';
}

function fallStep(f: Body): void {
  if (f.grounded) return;
  if (f.fastFall && f.vy <= 0) f.vy = -FAST_FALL;
  else f.vy = Math.max(-TERMINAL, f.vy - GRAVITY * specOf(f).fall * TICK_S);
}

function standingOnThin(stage: Stage, f: Fighter): boolean {
  return stage.platforms.some((p) => !p.solid && over(p, f.x) && Math.abs(f.y - p.y) < 0.01);
}

/** Integrates one tick of self-driven movement and collides. */
function move_(state: BrawlState, f: Body, events: BrawlEvent[]): void {
  const before = f.y;
  f.x += f.vx * TICK_S;
  if (f.grounded) {
    if (state.stage.platforms.some((p) => over(p, f.x) && Math.abs(f.y - p.y) < 0.01)) return;
    f.grounded = false;
    f.coyote = COYOTE_TICKS;
    // A charge or a ground attack that slid off the edge is lost.
    if (f.move !== null && !AIR_MOVES.has(f.move)) endMove(f);
    if (f.action === 'charge') {
      endMove(f);
      setAction(f, 'fall');
    }
    return;
  }
  f.y += f.vy * TICK_S;
  collide(state, f, before, events);
}

function collide(state: BrawlState, f: Body, beforeY: number, events: BrawlEvent[]): void {
  if (f.vy <= 0) {
    for (const p of state.stage.platforms) {
      if (!p.solid && f.drop > 0) continue;
      if (over(p, f.x) && beforeY >= p.y && f.y <= p.y) {
        land(f, p.y, events);
        return;
      }
    }
  }
  const main = mainOf(state.stage);
  const spec = specOf(f);
  const half = (main.width + spec.width) / 2;
  if (Math.abs(f.x - main.x) >= half || f.y >= main.y || f.y + spec.height <= main.y - SLAB) return;
  if (over(main, f.x) && beforeY + spec.height <= main.y - SLAB) {
    f.y = main.y - SLAB - spec.height;
    f.vy = Math.min(0, f.vy);
  } else {
    f.x = main.x + (f.x < main.x ? -half : half);
    f.vx = 0;
  }
}

function land(f: Body, y: number, events: BrawlEvent[]): void {
  const speed = Math.max(0, -f.vy);
  f.y = y;
  f.vy = 0;
  f.grounded = true;
  f.jumpsLeft = 2;
  f.recoveryLeft = true;
  f.spent = false;
  f.fastFall = false;
  f.ledgeUsed = false;
  f.climb = 0;
  f.coyote = 0;
  if (f.move !== null && AIR_MOVES.has(f.move)) endMove(f);
  if (f.hitstun === 0 && f.action !== 'dizzy') setAction(f, 'land');
  events.push({ kind: 'land', id: f.id, speed });
}

function tryLedge(state: BrawlState, f: Body, input: PadInput, events: BrawlEvent[]): boolean {
  const attacking = f.move !== null && !(f.move === 'recovery' && f.movePhase === 'recovery');
  if (f.grounded || attacking || f.ledgeCooldown > 0 || f.vy > 0 || input.y < -0.7) return false;
  const main = mainOf(state.stage);
  const spec = specOf(f);
  const side = f.x < main.x ? -1 : 1;
  const beyond = Math.abs(f.x - main.x) - main.width / 2;
  if (beyond < -0.1 || beyond > spec.width / 2 + 0.6) return false;
  if (f.y > main.y + 0.3 || f.y < main.y - spec.height - 0.4) return false;
  // Moving or steering away from the corner is not reaching for it.
  if (input.x * side > 0.5 || (f.vx * side > 1 && input.x * side >= 0)) return false;

  for (const other of bodies(state)) {
    if (other === f || other.action !== 'ledge' || other.ledge !== side) continue;
    other.ledge = 0;
    other.ledgeCooldown = LEDGE_COOLDOWN;
    other.invulnerable = 0;
    other.vx = side * 3;
    other.vy = 3;
    setAction(other, 'fall');
  }
  endMove(f);
  f.ledge = side;
  f.ledgeTicks = 0;
  f.x = main.x + side * ((main.width + spec.width) / 2);
  f.y = main.y - spec.height * 0.8;
  f.vx = 0;
  f.vy = 0;
  f.facing = side === 1 ? -1 : 1;
  f.jumpsLeft = 2;
  f.recoveryLeft = true;
  f.spent = false;
  f.fastFall = false;
  f.coyote = 0;
  f.climb = 0;
  if (!f.ledgeUsed) f.invulnerable = LEDGE_INVULNERABLE;
  f.ledgeUsed = true;
  setAction(f, 'ledge');
  events.push({ kind: 'ledge', id: f.id });
  return true;
}

function hang(state: BrawlState, f: Body, input: PadInput, events: BrawlEvent[]): void {
  f.ledgeTicks += 1;
  const side = f.ledge;
  const settled = f.ledgeTicks > LEDGE_SETTLE;
  const d = direction(input);
  const leave = (): void => {
    f.ledge = 0;
    f.ledgeCooldown = LEDGE_COOLDOWN;
    setAction(f, 'fall');
  };
  if (f.bufJump > 0 || (settled && d === 'up')) {
    f.bufJump = 0;
    leave();
    f.jumpsLeft = 1;
    f.vy = specOf(f).jumpSpeed * 0.9;
    f.climb = 24;
    events.push({ kind: 'jump', id: f.id, air: false });
  } else if (settled && d === 'side' && input.x * side < 0) {
    const main = mainOf(state.stage);
    leave();
    f.x = main.x + side * (main.width / 2 - specOf(f).width / 2);
    land(f, main.y, events);
  } else if ((settled && (d === 'down' || (d === 'side' && input.x * side > 0))) || f.ledgeTicks >= LEDGE_MAX) {
    leave();
    f.invulnerable = 0;
  }
}

/** Grounded bodies nudge each other aside; in the air they pass through. */
function pushApart(all: Body[]): void {
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const a = all[i] as Body;
      const b = all[j] as Body;
      if (!present(a) || !present(b) || !a.grounded || !b.grounded) continue;
      if (a.hitstop > 0 || b.hitstop > 0 || Math.abs(a.y - b.y) > 0.5) continue;
      const reach = ((specOf(a).width + specOf(b).width) / 2) * 0.8;
      const dx = b.x - a.x;
      if (Math.abs(dx) >= reach) continue;
      const nudge = Math.min(0.04, (reach - Math.abs(dx)) / 2) * (dx < 0 ? -1 : 1);
      a.x -= nudge;
      b.x += nudge;
    }
  }
}

interface Contact {
  readonly by: Body;
  readonly to: Body;
  readonly key: MoveKey;
  readonly charge: number;
  readonly facing: 1 | -1;
  readonly x: number;
  readonly y: number;
}

function touching(by: Body, to: Body, key: MoveKey): { x: number; y: number } | null {
  const mine = specOf(by);
  const theirs = specOf(to);
  for (const box of MOVES[key].hitboxes) {
    const cx = by.x + box.x * mine.reach * by.facing;
    const cy = by.y + box.y * mine.height;
    const px = clamp(cx, to.x - theirs.width / 2, to.x + theirs.width / 2);
    const py = clamp(cy, to.y, to.y + theirs.height);
    if (Math.hypot(cx - px, cy - py) <= box.r * mine.reach) return { x: px, y: py };
  }
  return null;
}

/** All contacts are found before any is applied, so simultaneous hits trade. */
function resolveHits(state: BrawlState, events: BrawlEvent[]): void {
  const contacts: Contact[] = [];
  const all = bodies(state);
  for (const by of all) {
    if (!present(by) || by.hitstop > 0 || by.move === null || by.movePhase !== 'active') continue;
    for (const to of all) {
      if (to === by || !present(to) || to.invulnerable > 0 || by.hits.includes(to.id)) continue;
      const at = touching(by, to, by.move);
      if (at) contacts.push({ by, to, key: by.move, charge: by.charge, facing: by.facing, ...at });
    }
  }
  // Staleness is judged on the swings before this one, whatever it hits now.
  const stale = contacts.map((c) =>
    Math.max(STALE_FLOOR, 1 - STALE_STEP * c.by.stale.filter((k) => k === c.key).length),
  );
  contacts.forEach((c, i) => {
    if (c.by.hits.length === 0) c.by.stale = [...c.by.stale, c.key].slice(-STALE_MEMORY);
    c.by.hits.push(c.to.id);
    applyHit(state, c, stale[i] as number, events);
  });
}

function applyHit(state: BrawlState, c: Contact, stale: number, events: BrawlEvent[]): void {
  const { by, to, key } = c;
  const data = MOVES[key];
  const smash = SMASHES.has(key);
  const power = specOf(by).power;
  const damage = (data.damage + (smash ? 8 * c.charge : 0)) * power * stale;
  const hitstop = data.hitstop + (smash ? Math.round(5 * c.charge) : 0);
  const away = to.x === by.x ? c.facing : to.x > by.x ? 1 : -1;
  const dir = data.away ? away : c.facing;
  by.hitstop = Math.max(by.hitstop, hitstop);
  to.hitstop = hitstop;

  if (to.action === 'shield') {
    to.shield -= damage * SHIELD_PER_DAMAGE;
    to.vx = dir * damage * 0.45;
    events.push({ kind: 'shieldHit', by: by.id, id: to.id, x: c.x, y: c.y });
    if (to.shield <= 0) {
      to.shield = 0;
      to.dizzy = DIZZY_TICKS;
      setAction(to, 'dizzy');
      events.push({ kind: 'shieldBreak', id: to.id });
    }
    return;
  }

  to.damage += damage;
  by.damageDealt += damage;
  const launch =
    (data.base + data.growth * to.damage) *
    (smash ? 1 + 0.19 * c.charge : 1) *
    (0.7 + 0.3 * stale) *
    power *
    (200 / (specOf(to).weight + 100));
  // A meteor into the floor bounces up instead.
  const degrees = data.angle < 0 && to.grounded ? -data.angle : data.angle;
  const radians = (degrees * Math.PI) / 180;

  if (to.action === 'dizzy') to.shield = SHIELD_AFTER_BREAK;
  endMove(to);
  to.ledge = 0;
  to.climb = 0;
  to.spent = false;
  to.fastFall = false;
  to.recoveryLeft = true;
  to.coyote = 0;
  to.jumpsLeft = Math.min(to.jumpsLeft, 1);
  to.vx = Math.cos(radians) * launch * dir;
  to.vy = Math.sin(radians) * launch;
  if (to.vy > 0) to.grounded = false;
  to.facing = dir === 1 ? -1 : 1;
  to.hitstun = Math.round(4 + launch * HITSTUN_PER_MS);
  to.diPending = true;
  to.lastLaunch = launch;
  to.lastHitBy = by.id;
  to.lastHitTick = state.tick;
  setAction(to, launch >= TUMBLE_SPEED ? 'tumble' : 'hurt');
  to.actionTick = 0;
  events.push({
    kind: 'hit',
    by: by.id,
    id: to.id,
    move: key,
    x: c.x,
    y: c.y,
    damage,
    launch,
    angle: Math.atan2(Math.sin(radians), Math.cos(radians) * dir),
    weight: clamp(launch / 40, 0, 1),
    lethal: willDie(state.stage, to),
  });
}

function resolveBlast(state: BrawlState, events: BrawlEvent[]): void {
  const all = bodies(state);
  for (const f of all) {
    if (!present(f)) continue;
    const side = crossed(state.stage, f.x, f.y);
    if (!side) continue;
    const credited = f.lastHitBy !== null && state.tick - f.lastHitTick <= CREDIT_TICKS;
    const killer = credited ? all.find((o) => o.id === f.lastHitBy) : undefined;
    if (killer) killer.kos += 1;
    f.falls += 1;
    if (state.config.mode !== 'practice') f.stocks = Math.max(0, f.stocks - 1);
    events.push({
      kind: 'ko',
      id: f.id,
      by: killer?.id ?? null,
      side,
      x: f.x,
      y: f.y,
      stocksLeft: f.stocks,
    });
    endMove(f);
    f.vx = 0;
    f.vy = 0;
    f.hitstop = 0;
    f.hitstun = 0;
    f.ledge = 0;
    f.lastHitBy = null;
    f.diPending = false;
    if (state.config.mode !== 'practice' && f.stocks === 0) {
      f.outTick = state.tick;
      setAction(f, 'out');
    } else {
      f.respawnIn = RESPAWN_TICKS;
      setAction(f, 'gone');
    }
  }
  // Out together: whoever dealt more is placed higher, as at the end of the match.
  const standing = all.filter((o) => o.action !== 'out').length;
  all
    .filter((f) => f.action === 'out' && f.outTick === state.tick)
    .sort((a, b) => b.damageDealt - a.damageDealt || a.seat - b.seat)
    .forEach((f, i) => (f.place = standing + 1 + i));
}

function respawn(f: Body, events: BrawlEvent[]): void {
  f.x = (f.seat - 1.5) * 1.1;
  f.y = RESPAWN_Y;
  f.grounded = false;
  f.damage = 0;
  f.shield = 1;
  f.invulnerable = RESPAWN_INVULNERABLE;
  f.jumpsLeft = 1;
  f.recoveryLeft = true;
  f.spent = false;
  f.fastFall = false;
  f.ledgeUsed = false;
  f.ledgeCooldown = 0;
  f.stale = [];
  f.bufJump = 0;
  f.bufAttack = 0;
  f.bufSmash = 0;
  f.bufSwing = 0;
  setAction(f, 'fall');
  events.push({ kind: 'respawn', id: f.id });
}
