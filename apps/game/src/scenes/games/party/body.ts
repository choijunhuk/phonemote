import { TICK_HZ, TRAY, type PartyEvent, type PartyInput, type PartyState, type Runner } from './types.js';

/**
 * The body every game shares: running, jumping, lunging and bumping into each
 * other. A game only says where the floor is and what a hit does.
 */

export const TICK_S = 1 / TICK_HZ;
export const RADIUS = 0.45;
/** Feet further apart than this and two bodies pass over each other. */
export const CLEARANCE = 1.4;
/** A lunge goes under anybody who has jumped this far above it. */
const DODGE = 0.8;
export const SPEED = 6;
export const GRAVITY = 100 / 3;
export const JUMP_SPEED = 10;
export const LUNGE_TICKS = 12;
export const LUNGE_SPEED = 11;
export const COOLDOWN = 60;
export const STUN = 18;
/** How long one attacker cannot hit the same victim again. */
export const REHIT = 90;
const ACCEL = 45 * TICK_S;
const FRICTION = 35 * TICK_S;
/** Gentle, so a knock of 9 m/s slides about two metres. */
const SKID = 20 * TICK_S;
const AIR = 20 * TICK_S;
const BUFFER = 7;
const COYOTE = 6;
const HIT_REACH = 1.15;

/** What a runner remembers between ticks that nobody else needs to see. */
export interface Body extends Runner {
  bufJump: number;
  coyote: number;
  hitBy: number | null;
  /** Ticks `hitBy` cannot hit again, and ticks it still gets the credit. */
  guard: number;
  credit: number;
  wins: number;
  /** Ticks until a fallen runner returns, in practice. */
  back: number;
}

export interface Party extends PartyState {
  readonly runners: Body[];
  /** Events raised between steps, handed out by the next one. */
  pending: PartyEvent[];
}

/** What a game adds to the body. */
export interface GameRules {
  readonly seconds: number;
  /** Decided by `count` rather than by who is left. */
  readonly counting: boolean;
  /** Launch speed of a lunge that lands. */
  readonly knock: number;
  readonly walls: boolean;
  setup(state: Party): PartyState['game'];
  step(state: Party, events: PartyEvent[]): void;
  speed?(state: Party, body: Body): number;
  /** Metres from the middle that everybody starts, if not the usual. */
  readonly ring?: number;
  /** `knock`, where it changes over the round. */
  power?(state: Party): number;
  /** Is there floor under this spot? Always, unless the game says otherwise. */
  floor?(state: Party, x: number, z: number): boolean;
  hit?(state: Party, by: Body, victim: Body, events: PartyEvent[]): void;
  /** Somewhere safe to come back to in practice. */
  spot?(state: Party): { x: number; z: number };
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** mulberry32 over `state.seed`, the only dice the rules have. */
export function random(state: { seed: number }): number {
  state.seed = (state.seed + 0x6d2b79f5) >>> 0;
  let t = state.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const alive = (state: Party): Body[] => state.runners.filter((r) => !r.out);

export function knockOut(state: Party, body: Body, events: PartyEvent[], by: number | null = null): void {
  if (body.out) return;
  body.out = true;
  body.outAt = state.clock;
  body.lunge = 0;
  body.back = TICK_HZ;
  events.push({ kind: 'out', id: body.id, by: by ?? (body.credit > 0 ? body.hitBy : null) });
}

/** Moves everybody one tick and lands the lunges. */
export function moveBodies(
  state: Party,
  rules: GameRules,
  inputs: ReadonlyMap<number, PartyInput>,
  events: PartyEvent[],
): void {
  for (const body of state.runners) {
    if (body.out) continue;
    steer(state, rules, body, inputs.get(body.id), events);
  }
  for (const body of state.runners) {
    if (!body.out && body.lunge > 0) strike(state, rules, body, events);
  }
  separate(state, rules);
}

function steer(
  state: Party,
  rules: GameRules,
  body: Body,
  input: PartyInput | undefined,
  events: PartyEvent[],
): void {
  if (body.cool > 0) body.cool -= 1;
  if (body.guard > 0) body.guard -= 1;
  if (body.credit > 0) body.credit -= 1;
  if (body.bufJump > 0) body.bufJump -= 1;
  body.coyote = body.grounded ? COYOTE : Math.max(0, body.coyote - 1);

  // A phone may send anything; keep it a stick.
  let x = Number.isFinite(input?.x) ? (input as PartyInput).x : 0;
  let z = Number.isFinite(input?.z) ? (input as PartyInput).z : 0;
  const push = Math.hypot(x, z);
  if (push > 1) {
    x /= push;
    z /= push;
  }
  const steering = push > 0.15;

  if (body.stun > 0) {
    body.stun -= 1;
    drag(body, 0, 0, SKID);
  } else {
    if (input?.jump) body.bufJump = BUFFER;
    if (body.lunge === 0) {
      if (steering) body.facing = Math.atan2(z, x);
      const top = rules.speed?.(state, body) ?? SPEED;
      const step = !body.grounded ? AIR : steering ? ACCEL : FRICTION;
      // Letting go in the air keeps the leap.
      if (steering || body.grounded) drag(body, steering ? x * top : 0, steering ? z * top : 0, step);
      if (input?.push && body.cool === 0) {
        body.lunge = LUNGE_TICKS;
        body.cool = COOLDOWN;
        events.push({ kind: 'lunge', id: body.id });
      }
    }
    if (body.lunge > 0) {
      body.vx = Math.cos(body.facing) * LUNGE_SPEED;
      body.vz = Math.sin(body.facing) * LUNGE_SPEED;
      body.lunge -= 1;
      if (body.lunge === 0) {
        body.vx *= 0.5;
        body.vz *= 0.5;
      }
    }
    if (body.bufJump > 0 && body.coyote > 0) {
      body.vy = JUMP_SPEED;
      body.grounded = false;
      body.coyote = 0;
      body.bufJump = 0;
      events.push({ kind: 'jump', id: body.id });
    }
  }

  body.x += body.vx * TICK_S;
  body.z += body.vz * TICK_S;
  const floor = rules.floor?.(state, body.x, body.z) ?? true;
  if (body.grounded && !floor) body.grounded = false;
  if (body.grounded) return;
  const before = body.y;
  body.vy -= GRAVITY * TICK_S;
  body.y += body.vy * TICK_S;
  if (floor && before >= 0 && body.y <= 0) {
    events.push({ kind: 'land', id: body.id, speed: -body.vy });
    body.y = 0;
    body.vy = 0;
    body.grounded = true;
  }
}

function drag(body: Body, vx: number, vz: number, step: number): void {
  const dx = vx - body.vx;
  const dz = vz - body.vz;
  const gap = Math.hypot(dx, dz);
  const part = gap <= step ? 1 : step / gap;
  body.vx += dx * part;
  body.vz += dz * part;
}

function strike(state: Party, rules: GameRules, by: Body, events: PartyEvent[]): void {
  const fx = Math.cos(by.facing);
  const fz = Math.sin(by.facing);
  for (const victim of state.runners) {
    if (victim === by || victim.out || victim.y - by.y >= DODGE || by.y - victim.y >= CLEARANCE) continue;
    if (victim.guard > 0 && victim.hitBy === by.id) continue;
    const dx = victim.x - by.x;
    const dz = victim.z - by.z;
    const gap = Math.hypot(dx, dz);
    if (gap > HIT_REACH || dx * fx + dz * fz < 0) continue;
    // Away from the attacker, leaning the way the lunge was going.
    let nx = (gap > 0 ? dx / gap : fx) + fx;
    let nz = (gap > 0 ? dz / gap : fz) + fz;
    const n = Math.hypot(nx, nz) || 1;
    nx /= n;
    nz /= n;
    const force = rules.power?.(state) ?? rules.knock;
    victim.vx = nx * force;
    victim.vz = nz * force;
    victim.stun = STUN;
    victim.lunge = 0;
    victim.hitBy = by.id;
    victim.guard = REHIT;
    victim.credit = 2 * TICK_HZ;
    by.lunge = 0;
    by.vx *= 0.2;
    by.vz *= 0.2;
    events.push({ kind: 'bump', id: victim.id, by: by.id, x: victim.x, z: victim.z, force });
    rules.hit?.(state, by, victim, events);
    return;
  }
}

export function confine(body: { x: number; z: number }, limit = TRAY - RADIUS): void {
  const d = Math.hypot(body.x, body.z);
  if (d <= limit) return;
  body.x *= limit / d;
  body.z *= limit / d;
}

/** A few passes, so that a heap of ten comes apart rather than only jostling. */
export function separate(state: Party, rules: GameRules): void {
  const list = alive(state);
  for (let pass = 0; pass < 12; pass += 1) {
    let moved = false;
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i] as Body;
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j] as Body;
        if (Math.abs(a.y - b.y) >= CLEARANCE) continue;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let d = Math.hypot(dx, dz);
        const overlap = 2 * RADIUS - d;
        if (overlap <= 1e-3) continue;
        if (d < 1e-6) {
          dx = Math.cos(a.id + b.id);
          dz = Math.sin(a.id + b.id);
          d = 1;
        }
        const half = overlap / 2 / d;
        a.x -= dx * half;
        a.z -= dz * half;
        b.x += dx * half;
        b.z += dz * half;
        moved = true;
      }
    }
    if (rules.walls) for (const body of list) confine(body);
    if (!moved) return;
  }
}
