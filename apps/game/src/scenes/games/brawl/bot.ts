import { ROSTER } from './roster.js';
import { NO_INPUT, type BrawlState, type Fighter, type PadInput, type Platform } from './types.js';

/**
 * A CPU that plays like a decent casual opponent.
 *
 * It presses the same buttons a phone does and reads only what is on screen.
 * `level` (0..1) shortens its pauses and reactions; its dice are its own, so the
 * same seed against the same fight presses the same buttons.
 */

export interface Bot {
  readonly id: number;
  readonly level: number;
  /** PRNG state. */
  rng: number;
  target: number | null;
  retarget: number;
  /** Ticks before it will attack again. */
  rest: number;
  /** Ticks left holding a smash. */
  charging: number;
  smashed: boolean;
  jumpWait: number;
  /** Ticks until it has noticed an incoming attack, then ticks it shields. */
  notice: number;
  guard: number;
}

export function createBot(id: number, seed: number, level: number): Bot {
  return {
    id,
    level: Math.min(1, Math.max(0, level)),
    rng: (seed ^ Math.imul(id, 0x9e3779b1)) >>> 0,
    target: null,
    retarget: 0,
    rest: 30,
    charging: 0,
    smashed: false,
    jumpWait: 0,
    notice: 0,
    guard: 0,
  };
}

/** mulberry32. */
function random(bot: Bot): number {
  bot.rng = (bot.rng + 0x6d2b79f5) >>> 0;
  let t = bot.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const here = (f: Fighter): boolean => f.action !== 'gone' && f.action !== 'out';

function pickTarget(bot: Bot, state: BrawlState, self: Fighter): Fighter | null {
  const rivals = state.fighters.filter((f) => f !== self && here(f));
  bot.retarget -= 1;
  const kept = rivals.find((f) => f.id === bot.target);
  if (kept && bot.retarget > 0) return kept;
  let best: Fighter | null = null;
  let bestScore = Infinity;
  for (const rival of rivals) {
    const distance = Math.hypot(rival.x - self.x, rival.y - self.y);
    // Somebody another CPU is already on is worth less, a person doubly so.
    const crowd = state.fighters.filter(
      (o) => o.cpu && o !== self && here(o) && Math.hypot(o.x - rival.x, o.y - rival.y) < distance,
    ).length;
    const score =
      distance - rival.damage * 0.03 + crowd * (rival.cpu ? 2.5 : 5) - (rival === kept ? 2 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = rival;
    }
  }
  bot.target = best?.id ?? null;
  bot.retarget = 90;
  return best;
}

export function botInput(bot: Bot, state: BrawlState): PadInput {
  const self = state.fighters.find((f) => f.id === bot.id);
  if (!self || state.phase !== 'fight' || !here(self)) {
    bot.charging = 0;
    bot.smashed = false;
    return NO_INPUT;
  }
  const input = decide(bot, state, self);
  bot.smashed = input.smash;
  return input;
}

function press(part: Partial<PadInput>): PadInput {
  return { ...NO_INPUT, ...part };
}

function decide(bot: Bot, state: BrawlState, self: Fighter): PadInput {
  const main = state.stage.platforms[0] as Platform;
  const edge = main.width / 2;
  const side = self.x < main.x ? -1 : 1;
  const outside = Math.abs(self.x - main.x) - edge;
  if (bot.rest > 0) bot.rest -= 1;
  if (bot.jumpWait > 0) bot.jumpWait -= 1;

  if (self.action === 'ledge') {
    if (self.actionTick < 18 || bot.jumpWait > 0) return NO_INPUT;
    bot.jumpWait = 20;
    return random(bot) < 0.5 ? press({ jump: true }) : press({ x: -side });
  }
  // Launched: hold towards the middle and up to bend the flight.
  if (self.hitstun > 0 || self.action === 'dizzy') {
    bot.charging = 0;
    return press({ x: -side * 0.7, y: 0.7 });
  }
  if (!self.grounded && (outside > -0.2 || self.y < main.y - 0.2)) return comeBack(bot, self, side, outside);

  const target = pickTarget(bot, state, self);
  if (!target) return NO_INPUT;
  const dx = target.x - self.x;
  const dy = target.y - self.y;
  const toward = dx < 0 ? -1 : 1;
  const reach = ROSTER[self.key].reach;

  if (bot.charging > 0) {
    bot.charging -= 1;
    const y = dy > 1.3 ? 1 : 0;
    return press({ x: y ? 0 : toward * 0.6, y, smash: bot.charging > 0 });
  }

  const shield = guard(bot, state, self);
  if (shield) return shield;

  const vulnerable = target.action === 'dizzy' || target.hitstun > 8 || target.damage > 85;
  const reachable = here(target) && target.invulnerable === 0 && Math.abs(target.x - main.x) < edge + 1;

  if (bot.rest === 0 && reachable && self.move === null) {
    // A short arm has to step in closer, or it only ever hits air.
    const near = Math.abs(dx) < 1.15 * reach + ROSTER[target.key].width / 2 && Math.abs(dy) < 1.2;
    const above = Math.abs(dx) < 1.1 && dy > 0.8 && dy < 2.8;
    if (near || above) {
      bot.rest = Math.round(8 + (1 - bot.level) * 34 + random(bot) * 24);
      if (self.grounded) {
        if (vulnerable && random(bot) < 0.75 && !bot.smashed) {
          bot.charging = target.action === 'dizzy' ? 50 : Math.round(4 + random(bot) * 22);
          return press({ x: above ? 0 : toward * 0.6, y: above ? 1 : 0, smash: true });
        }
        if (above) return press({ y: 1, attack: true });
        const roll = random(bot);
        if (roll < 0.35) return press({ x: toward * 0.3, attack: true });
        if (roll < 0.45) return press({ x: toward * 0.3, y: -1, attack: true });
        return press({ x: toward, attack: true });
      }
      const y = above ? 1 : dy < -0.8 && outside < -1 ? -1 : 0;
      return press({ x: y ? 0 : toward * 0.8, y, attack: true });
    }
  }

  // Approach, stopping at swinging distance and never past an edge.
  let x = Math.abs(dx) > reach ? toward : 0;
  if (x === 0 && self.facing !== toward && self.grounded) x = toward * 0.3;
  const ahead = self.x + x * 1.4 + self.vx * 0.15 - main.x;
  const onMain = self.y < main.y + 0.1;
  if ((onMain || !self.grounded) && Math.abs(ahead) > edge - 0.5 && ahead * x > 0) x = 0;
  if (!self.grounded && Math.abs(self.x + self.vx * 0.35 - main.x) > edge - 0.4) x = -side;

  if (bot.jumpWait === 0 && Math.abs(dx) < 4) {
    const climb = dy > 1.4 && (self.grounded || (self.vy < 1 && self.jumpsLeft > 0));
    if (climb) {
      bot.jumpWait = 16;
      return press({ x, jump: true });
    }
    // Off a thin platform, down to somebody below.
    if (dy < -1.6 && self.grounded && !onMain) return press({ y: -1 });
  }
  return press({ x });
}

/** Seeing a swing coming takes a person 12 to 20 ticks, so it does here too. */
function guard(bot: Bot, state: BrawlState, self: Fighter): PadInput | null {
  if (bot.guard > 0) {
    bot.guard -= 1;
    return press({ shield: true });
  }
  if (bot.notice > 0) {
    bot.notice -= 1;
    if (bot.notice === 0 && self.grounded && self.shield > 0.3) bot.guard = 14;
    return null;
  }
  const threat = state.fighters.some(
    (f) =>
      f !== self &&
      here(f) &&
      (f.action === 'charge' || (f.movePhase === 'startup' && f.actionTick === 1)) &&
      Math.hypot(f.x - self.x, f.y - self.y) < 2.8,
  );
  if (threat && random(bot) < 0.15 + bot.level * 0.35) bot.notice = Math.round(20 - bot.level * 8);
  return null;
}

/** Back to the stage: drift in, spend the air jump, then the recovery. */
function comeBack(bot: Bot, self: Fighter, side: -1 | 1, outside: number): PadInput {
  bot.charging = 0;
  // Under the stage there is nothing to jump to: get out from below first.
  const x = self.y < -1.2 && outside < 0.3 ? side : -side;
  const falling = self.vy <= 0;
  const low = self.y < 0.6 || outside > 4;
  if (falling && low && bot.jumpWait === 0) {
    if (self.jumpsLeft > 0) {
      bot.jumpWait = 18;
      return press({ x, jump: true });
    }
    if (self.recoveryLeft && self.move === null && !bot.smashed && (self.y < -0.5 || outside > 3)) {
      return press({ x: x * 0.5, y: 0.87, smash: true });
    }
  }
  // Still attacking on the way in would keep the hands off the ledge.
  return press({ x });
}
