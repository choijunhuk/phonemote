import { describe, expect, it } from 'vitest';
import { createPartyBot, thinkParty } from '../bot.js';
import { createParty, stepParty } from '../rules.js';
import { GAME_KEYS, NO_INPUT, TICK_HZ, type PartyGameKey, type PartyState } from '../types.js';

const LEVELS = [0, 0.25, 0.5, 0.75, 1];

function set(seed: number, watch: (s: PartyState) => void = () => {}) {
  const state = createParty({
    mode: 'versus',
    seed,
    rounds: 6,
    entrants: Array.from({ length: 10 }, (_, i) => ({ id: i + 1, key: 'bolt', cpu: true })),
  });
  const level = (i: number): number => (i + seed) % 5;
  const bots = state.runners.map((r, i) => createPartyBot(r.id, seed, LEVELS[level(i)]!));
  const rounds = new Map<PartyGameKey, number>();
  for (let i = 0; i < 600 * TICK_HZ && state.phase !== 'over'; i += 1) {
    const events = stepParty(state, new Map(bots.map((b) => [b.id, thinkParty(b, state)])));
    if (events.some((e) => e.kind === 'scored')) rounds.set(state.game.key, state.clock / TICK_HZ);
    watch(state);
  }
  return { state, rounds, level };
}

// Whole matches, tick by tick: a second or two alone, several on a busy machine.
describe('party bots', { timeout: 30_000 }, () => {
  it('play the same set from the same seed', () => {
    expect(set(3).state).toEqual(set(3).state);
    expect(set(3).state.runners).not.toEqual(set(4).state.runners);
  });

  it('finish whole sets, every game lasting long enough, the sharper ones ahead', () => {
    const points = [0, 0, 0, 0, 0];
    const lengths = new Map<PartyGameKey, number>(GAME_KEYS.map((k) => [k, 0]));
    const bad: string[] = [];
    const SEEDS = 10;
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const { state, rounds, level } = set(seed, (s) => {
        for (const r of s.runners) {
          if (!Number.isFinite(r.x + r.y + r.z + r.vx + r.vy + r.vz)) bad.push(`${seed}:${r.id}`);
        }
      });
      expect(state.phase).toBe('over');
      state.runners.forEach((r, i) => (points[level(i)]! += r.total));
      for (const [key, seconds] of rounds) lengths.set(key, lengths.get(key)! + seconds / SEEDS);
    }
    expect(bad).toEqual([]);
    expect(points[4]).toBeGreaterThan(points[2]!);
    expect(points[2]).toBeGreaterThan(points[0]!);
    for (const [key, seconds] of lengths) {
      expect(seconds, key).toBeGreaterThan(19);
      expect(seconds, key).toBeLessThan(50);
    }
  });

  it('press nothing outside play', () => {
    const state = createParty({ mode: 'versus', seed: 1, entrants: [{ id: 1, key: 'bolt', cpu: true }] });
    expect(thinkParty(createPartyBot(1, 1, 1), state)).toEqual(NO_INPUT);
    expect(thinkParty(createPartyBot(9, 1, 1), state)).toEqual(NO_INPUT);
  });
});
