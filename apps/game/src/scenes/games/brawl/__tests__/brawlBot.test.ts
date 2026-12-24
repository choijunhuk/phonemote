import { describe, expect, it } from 'vitest';
import { botInput, createBot } from '../bot.js';
import { createBrawl, stepBrawl } from '../rules.js';
import { FIGHTER_KEYS, type BrawlEvent, type BrawlState } from '../types.js';

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const LIMIT = 180 * 60;

function fight(seed: number, ticks: number, watch: (s: BrawlState, e: BrawlEvent[]) => void = () => {}) {
  const state = createBrawl({
    mode: 'versus',
    seed,
    stocks: 3,
    timeLimit: LIMIT,
    entrants: FIGHTER_KEYS.map((_, i) => ({
      id: -1 - i,
      key: FIGHTER_KEYS[(i + seed) % 4]!,
      cpu: true,
    })),
  });
  const bots = state.fighters.map((f) => createBot(f.id, seed, 0.6));
  for (let i = 0; i < ticks && state.phase !== 'over'; i += 1) {
    watch(state, stepBrawl(state, new Map(bots.map((b) => [b.id, botInput(b, state)]))));
  }
  return state;
}

describe('bots', () => {
  it('play the same fight from the same seed', () => {
    expect(fight(3, 1800)).toEqual(fight(3, 1800));
    expect(fight(3, 1800).fighters).not.toEqual(fight(4, 1800).fighters);
  });

  it('never produce a number that is not one, over a minute of 20 fights', () => {
    const bad: string[] = [];
    for (const seed of SEEDS) {
      fight(seed, 180 + 3600, (s) => {
        for (const f of s.fighters) {
          for (const [name, value] of Object.entries(f)) {
            if (typeof value === 'number' && !Number.isFinite(value)) bad.push(`${seed}:${f.id}:${name}`);
          }
        }
      });
    }
    expect(bad).toEqual([]);
  });

  it('finish three-stock fights in time, mostly by knocking each other out', () => {
    let kos = 0;
    let alone = 0;
    let inTime = 0;
    const lengths: number[] = [];
    for (const seed of SEEDS) {
      const end = fight(seed, LIMIT + 400, (_, events) => {
        for (const e of events) {
          if (e.kind !== 'ko') continue;
          kos += 1;
          if (e.by === null) alone += 1;
        }
      });
      expect(end.phase).toBe('over');
      if (end.timeLeft > 0) inTime += 1;
      lengths.push((LIMIT - end.timeLeft) / 60);
    }
    lengths.sort((a, b) => a - b);
    console.log('bot fights', {
      kos,
      selfDestructShare: alone / kos,
      endedByStocks: `${inTime}/${SEEDS.length}`,
      seconds: { min: lengths[0], median: lengths[10], max: lengths[19] },
    });
    expect(alone / kos).toBeLessThan(0.1);
    expect(inTime).toBeGreaterThanOrEqual(15);
  });

  it('get back from off the stage', () => {
    for (const [x, y] of [
      [11, 1],
      [-10, -1],
      [8.5, -2],
    ] as const) {
      const state = createBrawl({
        mode: 'versus',
        seed: 1,
        stocks: 3,
        timeLimit: LIMIT,
        entrants: [
          { id: -1, key: 'bolt', cpu: true },
          { id: 2, key: 'bolt', cpu: false },
        ],
      });
      while (state.phase === 'countdown') stepBrawl(state, new Map());
      const f = state.fighters[0]!;
      Object.assign(f, { x, y, grounded: false, action: 'fall', jumpsLeft: 1 });
      const bot = createBot(-1, 1, 0.6);
      let safe = false;
      for (let i = 0; i < 240 && !safe; i += 1) {
        stepBrawl(state, new Map([[-1, botInput(bot, state)]]));
        safe = f.grounded && Math.abs(f.x) < 7.5;
      }
      expect(safe, `from ${x},${y}`).toBe(true);
    }
  });
});
