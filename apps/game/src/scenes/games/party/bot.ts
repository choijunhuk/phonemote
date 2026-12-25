import { CLEARANCE, SPEED, clamp, random, type Body, type Party } from './body.js';
import type { Falling } from './games/coins.js';
import { HIGH, LOW, halfTurn } from './games/rope.js';
import { tileAt } from './games/tiles.js';
import { COIN_BLINK, NO_INPUT, TICK_HZ, TRAY, type PartyInput, type PartyState, type Tile } from './types.js';

/**
 * A CPU that plays like a person at a party: it sees late, aims loosely,
 * dithers, and has habits of its own.
 *
 * It presses what a phone can and reads only what is on screen. `level` (0..1)
 * shortens its reactions and steadies its hand; `seed` also gives it a temper.
 * Its dice are its own, so the rules' next throw stays unknown to it.
 */
export interface PartyBot {
  readonly id: number;
  readonly level: number;
  /** PRNG state. */
  seed: number;
  /** 0..1: keen to shove, keen to hop, fondness for the middle. */
  readonly grit: number;
  readonly bounce: number;
  readonly caution: number;
  /** Ticks until it looks again, and what it decided the last time it did. */
  think: number;
  x: number;
  z: number;
  /** Ticks until a planned jump or lunge; -1 for none. */
  jumpIn: number;
  pushIn: number;
  /** Rope: which pass of which bar has been judged already. */
  seen: number[];
}

export function createPartyBot(id: number, seed: number, level: number): PartyBot {
  const dice = { seed: (seed ^ Math.imul(id, 0x9e3779b1)) >>> 0 };
  return {
    id,
    level: clamp(level, 0, 1),
    grit: random(dice),
    bounce: random(dice),
    caution: random(dice),
    seed: dice.seed,
    think: 10,
    x: 0,
    z: 0,
    jumpIn: -1,
    pushIn: -1,
    seen: [],
  };
}

export function thinkParty(bot: PartyBot, state: PartyState): PartyInput {
  const party = state as Party;
  const self = party.runners.find((r) => r.id === bot.id);
  if (!self || state.phase !== 'play' || self.out) {
    // Nobody is off the mark the instant it says go.
    bot.think = 6 + Math.round((1 - bot.level) * 12 + random(bot) * 10);
    bot.x = bot.z = 0;
    bot.jumpIn = bot.pushIn = -1;
    bot.seen = [];
    return NO_INPUT;
  }
  bot.think -= 1;
  const fresh = bot.think <= 0;
  if (fresh) bot.think = Math.round(5 + (1 - bot.level) * 14 + random(bot) * 6);
  const others = party.runners.filter((r) => r !== self && !r.out);
  switch (state.game.key) {
    case 'tiles':
      tilesBrain(bot, party, self, others, fresh);
      break;
    case 'bomb':
      bombBrain(bot, party, self, others, fresh);
      break;
    case 'sumo':
      sumoBrain(bot, party, self, others, fresh);
      break;
    case 'coins':
      coinsBrain(bot, party, self, others, fresh);
      break;
    case 'rope':
      ropeBrain(bot, party, self, others, fresh);
      break;
    case 'paint':
      paintBrain(bot, party, self, others, fresh);
      break;
  }
  const jump = bot.jumpIn === 0;
  const push = bot.pushIn === 0;
  if (bot.jumpIn >= 0) bot.jumpIn -= 1;
  if (bot.pushIn >= 0) bot.pushIn -= 1;
  return { x: bot.x, z: bot.z, jump, push };
}

/** Points the stick, off by as much as the bot is clumsy; now and then it just stops. */
function aim(bot: PartyBot, dx: number, dz: number, dither = true): void {
  const d = Math.hypot(dx, dz);
  if (d < 0.05 || (dither && random(bot) < (1 - bot.level) * 0.08)) {
    bot.x = bot.z = 0;
    return;
  }
  const a = Math.atan2(dz, dx) + (random(bot) - 0.5) * (1 - bot.level) * 1.1;
  bot.x = Math.cos(a);
  bot.z = Math.sin(a);
}

const gapTo = (a: Body, b: Body): number => Math.hypot(a.x - b.x, a.z - b.z);

function nearest(self: Body, list: readonly Body[]): Body | null {
  let best: Body | null = null;
  for (const other of list) if (!best || gapTo(self, other) < gapTo(self, best)) best = other;
  return best;
}

/** Plans a lunge if the other is in front and close: keen ones try from further off. */
function shove(bot: PartyBot, self: Body, other: Body, keen: number): void {
  if (bot.pushIn >= 0 || self.cool > 0 || Math.abs(other.y - self.y) >= CLEARANCE) return;
  const d = gapTo(self, other);
  if (d > 1.4 + bot.grit) return;
  const ahead = (other.x - self.x) * Math.cos(self.facing) + (other.z - self.z) * Math.sin(self.facing);
  if (ahead < d * 0.7 || random(bot) > keen) return;
  bot.pushIn = Math.round((1 - bot.level) * 8 * random(bot));
}

/** Eight to sixteen ways to go; take the best by `score`. */
function choose(bot: PartyBot, self: Body, reach: number, score: (x: number, z: number) => number): void {
  let bx = 0;
  let bz = 0;
  let best = -Infinity;
  const spin = random(bot);
  for (let i = 0; i < 16; i += 1) {
    const a = ((i + spin) / 16) * Math.PI * 2;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    // Keeping the same way is worth a little, or it would jitter on the spot.
    const value =
      score(self.x + dx * reach, self.z + dz * reach) +
      (dx * bot.x + dz * bot.z) * 0.3 +
      random(bot) * (1 - bot.level) * 2.5;
    if (value > best) {
      best = value;
      bx = dx;
      bz = dz;
    }
  }
  aim(bot, bx, bz, false);
}

function tilesBrain(bot: PartyBot, state: Party, self: Body, others: Body[], fresh: boolean): void {
  if (state.game.key !== 'tiles') return;
  const floor = state.game.tiles;
  const worth = (x: number, z: number): number => {
    const tile: Tile | undefined = floor[tileAt(x, z)];
    if (!tile || tile.mood === 'gone') return -1;
    return tile.mood === 'whole' ? 1 : 0.4 * (tile.left / 36);
  };
  if (fresh) {
    choose(bot, self, 1.5, (x, z) => {
      let score = worth(x, z) * 3 + worth((x + self.x) / 2, (z + self.z) / 2);
      // What lies beyond, so as not to walk into a dead end.
      score += worth(x * 2 - self.x, z * 2 - self.z) * 1.5;
      for (const o of others) score -= Math.max(0, 2.5 - Math.hypot(o.x - x, o.z - z)) * (0.2 + 0.4 * bot.caution);
      return score - Math.hypot(x, z) * 0.06;
    });
    if (random(bot) < (1 - bot.level) * 0.04) bot.x = bot.z = 0;
  }
  if (bot.jumpIn >= 0 || !self.grounded) return;
  const under = floor[tileAt(self.x, self.z)];
  const hole = worth(self.x + self.vx * 0.2, self.z + self.vz * 0.2) < 0;
  const late = under !== undefined && under.mood === 'shaking' && under.left < 10 + bot.level * 12;
  // Hopping spares the floor, and the good ones know it.
  const hop = random(bot) < bot.level * bot.level * (0.06 + bot.bounce * 0.12);
  if ((hole && random(bot) < 0.3 + bot.level * 0.6) || (late && random(bot) < bot.level * 0.5) || hop) {
    bot.jumpIn = Math.round((1 - bot.level) * 6 * random(bot));
  }
}

function bombBrain(bot: PartyBot, state: Party, self: Body, others: Body[], fresh: boolean): void {
  if (state.game.key !== 'bomb') return;
  const bombs = state.game.bombs;
  const holding = bombs.some((b) => b.holder === self.id);
  const holders = others.filter((o) => bombs.some((b) => b.holder === o.id));
  if (holding) {
    const free = others.filter((o) => !holders.includes(o));
    const prey = nearest(self, free);
    if (!prey) return;
    if (fresh) {
      const lead = 0.25 * bot.level;
      aim(bot, prey.x + prey.vx * lead - self.x, prey.z + prey.vz * lead - self.z, false);
    }
    shove(bot, self, prey, 0.1 + bot.level * 0.25);
    return;
  }
  const threat = nearest(self, holders);
  if (fresh) {
    if (!threat || gapTo(self, threat) > 7) {
      // Nothing close: drift towards the middle, where there are ways out.
      aim(bot, -self.x + (random(bot) - 0.5) * 6, -self.z + (random(bot) - 0.5) * 6);
    } else {
      choose(bot, self, 2, (x, z) => {
        const edge = Math.hypot(x, z);
        let score = 0;
        for (const h of holders) score += Math.min(8, Math.hypot(h.x - x, h.z - z));
        score -= Math.max(0, edge - (TRAY - 2.5)) * 4;
        // Somebody between it and the bomb is as good as a wall.
        for (const o of others) {
          if (holders.includes(o)) continue;
          const toThreat = Math.hypot(threat.x - x, threat.z - z);
          const screen = Math.hypot(o.x - x, o.z - z) + Math.hypot(o.x - threat.x, o.z - threat.z) - toThreat;
          if (screen < 0.8 && Math.hypot(o.x - x, o.z - z) > 1) score += bot.level;
        }
        return score;
      });
    }
  }
  if (threat && self.grounded && bot.jumpIn < 0 && gapTo(self, threat) < 1.8 && random(bot) < bot.level * 0.08) {
    bot.jumpIn = 0;
  }
}

function sumoBrain(bot: PartyBot, state: Party, self: Body, others: Body[], fresh: boolean): void {
  if (state.game.key !== 'sumo') return;
  const ring = state.game;
  // A warning on screen is heeded by those who are watching for it.
  const radius = (ring.warn ?? 0) > 0 && bot.level > 0.2 ? (ring.next ?? ring.radius) : ring.radius;
  const mine = Math.hypot(self.x, self.z);
  const safe = radius * (0.35 + 0.35 * (1 - bot.level) + 0.15 * (1 - bot.caution));
  // Worth going for: further out than itself, and near the drop.
  let mark: Body | null = null;
  let best = 0;
  for (const o of others) {
    const out = Math.hypot(o.x, o.z);
    const d = gapTo(self, o);
    const behind = out > 0 ? ((o.x - self.x) * o.x + (o.z - self.z) * o.z) / (out * (d || 1)) : 0;
    const value = behind * 2 + out / radius - d * 0.25 + bot.grit;
    if (behind > 0.2 && value > best) {
      best = value;
      mark = o;
    }
  }
  if (fresh) {
    if (mine > radius - 1.4) aim(bot, -self.x, -self.z, false);
    else {
      choose(bot, self, 1.2, (x, z) => {
        const out = Math.hypot(x, z);
        let score = -Math.max(0, out - safe) * 3 - out * 0.2;
        if (mark) score -= Math.hypot(mark.x - x, mark.z - z) * (0.6 + bot.grit);
        // Whoever stands further in can knock it off; the good ones will not have that.
        for (const o of others) {
          if (o !== mark && Math.hypot(o.x, o.z) < out) {
            score -= Math.max(0, 3 - Math.hypot(o.x - x, o.z - z)) * bot.level * 1.5;
          }
        }
        return score;
      });
      if (random(bot) < (1 - bot.level) * 0.1) bot.x = bot.z = 0;
    }
  }
  // A lunge carries on; never start one that would carry it over.
  const carry = Math.hypot(self.x + Math.cos(self.facing) * 2.4, self.z + Math.sin(self.facing) * 2.4);
  if (carry < ring.radius - 0.2 * bot.level) {
    const target = mark ?? nearest(self, others);
    // Everybody sizes each other up before the first shoves.
    const settled = Math.min(1, state.clock / (6 * TICK_HZ));
    if (target) shove(bot, self, target, settled * (mark ? 0.05 + bot.level * 0.3 : bot.grit * 0.04));
  }
  const coming = others.some((o) => o.lunge > 6 && gapTo(self, o) < 2.6);
  if (coming && self.grounded && bot.jumpIn < 0 && mine < radius - 0.5 && random(bot) < bot.level * bot.level * 0.35) {
    bot.jumpIn = 0;
  }
}

function coinsBrain(bot: PartyBot, state: Party, self: Body, others: Body[], fresh: boolean): void {
  if (state.game.key !== 'coins') return;
  const list = state.game.coins as Falling[];
  const rich = others.filter((o) => o.count >= 3 && gapTo(self, o) < 3).sort((a, b) => b.count - a.count)[0];
  if (fresh) {
    let goal: { x: number; z: number } | null = null;
    let best = 0;
    for (const coin of list) {
      const d = Math.hypot(coin.x - self.x, coin.z - self.z);
      // Gone before it gets there is not worth setting out for. It shows by blinking.
      if (coin.left < COIN_BLINK && coin.left < (d / SPEED) * TICK_HZ) continue;
      const closer = others.filter((o) => Math.hypot(coin.x - o.x, coin.z - o.z) < d * 0.8).length;
      const value = (coin.worth === 5 ? 3 : 1) / ((d + 1.2) * (1 + closer * bot.level * 0.6));
      if (value * (1 + random(bot) * (1 - bot.level)) > best) {
        best = value;
        goal = coin;
      }
    }
    if (rich && bot.grit > 0.6 && self.cool === 0 && best < 0.4) goal = rich;
    if (goal) aim(bot, goal.x - self.x, goal.z - self.z);
    else aim(bot, -self.x, -self.z);
  }
  if (rich) shove(bot, self, rich, bot.grit * (0.1 + bot.level * 0.2));
}

/**
 * Times each pass of each bar once: when to leave the floor, with an error that
 * shrinks with level, and now and then it simply is not paying attention.
 */
function ropeBrain(bot: PartyBot, state: Party, self: Body, others: Body[], fresh: boolean): void {
  if (state.game.key !== 'rope') return;
  const bars = state.game.bars;
  const mine = Math.atan2(self.z, self.x);
  const eta = (i: number): number => {
    const b = bars[i] as (typeof bars)[number];
    const ahead = halfTurn(mine - b.angle) * Math.sign(b.speed);
    return (ahead < -0.02 ? ahead + Math.PI : Math.max(0, ahead)) / Math.abs(b.speed || 1);
  };
  const highSoon = bars.some((b, i) => b.height === HIGH && b.speed !== 0 && eta(i) < 20 + bot.level * 6);
  bars.forEach((b, i) => {
    if (b.height !== LOW || b.speed === 0 || (b.ghost ?? 0) > 20) return;
    const ticks = eta(i);
    if (ticks > 30) {
      if (bot.seen[i] === 1) bot.seen[i] = 0;
      return;
    }
    if (bot.seen[i] === 1 || !self.grounded) return;
    bot.seen[i] = 1;
    // Asleep this time round.
    if (random(bot) < 0.005 + (1 - bot.level) ** 2 * 0.08) return;
    const error = (random(bot) + random(bot) + random(bot) - 1.5) * (3 + (1 - bot.level) * 16);
    if (highSoon && random(bot) < 0.4 + bot.level * 0.6) return;
    bot.jumpIn = Math.max(0, Math.round(ticks - 11 + error));
  });
  if (fresh) {
    const mid = 4 + bot.caution * 4;
    const d = Math.hypot(self.x, self.z) || 1;
    const out = clamp(mid - d, -1, 1);
    let x = (self.x / d) * out;
    let z = (self.z / d) * out;
    for (const o of others) {
      const gap = gapTo(self, o);
      if (gap < 2) {
        x += (self.x - o.x) / (gap * gap || 1);
        z += (self.z - o.z) / (gap * gap || 1);
      }
    }
    if (Math.hypot(x, z) > 0.5) aim(bot, x, z);
    else bot.x = bot.z = 0;
  }
  const near = nearest(self, others);
  // Tripping somebody up as the bar arrives.
  if (near && bot.grit > 0.7 && bot.jumpIn < 0) shove(bot, self, near, 0.01 * bot.level);
}

function paintBrain(bot: PartyBot, state: Party, self: Body, others: Body[], fresh: boolean): void {
  if (state.game.key !== 'paint') return;
  const cells = state.game.cells;
  const want = (owner: number): number => (owner === self.id ? 0 : owner === 0 ? 1 : 0.8 + bot.grit * 0.4);
  const around = (x: number, z: number): number => {
    let sum = 0;
    for (const cell of cells) {
      if ((cell.x - x) ** 2 + (cell.z - z) ** 2 < 5) sum += want(cell.owner);
    }
    return sum;
  };
  // Heads for the best patch going, until it has got there or painted it.
  if (fresh && random(bot) < (1 - bot.level) * 0.2) {
    // Stands admiring its work.
    bot.x = bot.z = 0;
  } else if (fresh) {
    const ahead = around(self.x + bot.x * 2, self.z + bot.z * 2);
    if ((bot.x === 0 && bot.z === 0) || ahead < 2.5 + bot.level * 2.5) {
      choose(bot, self, 2.5, (x, z) => {
        if (Math.hypot(x, z) > TRAY - 1) return -20;
        let score = around(x, z) + around(x * 2 - self.x, z * 2 - self.z) * 0.6;
        for (const o of others) score -= Math.max(0, 2.5 - Math.hypot(o.x - x, o.z - z)) * bot.caution;
        return score * (0.2 + bot.level);
      });
    }
  }
  if (self.cool === 0 && bot.pushIn < 0 && random(bot) < bot.level * bot.level * 0.1) {
    if (around(self.x + Math.cos(self.facing) * 2, self.z + Math.sin(self.facing) * 2) > 4) bot.pushIn = 0;
  }
}
