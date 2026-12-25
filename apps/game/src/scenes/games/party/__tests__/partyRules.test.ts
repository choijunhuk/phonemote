import { describe, expect, it } from 'vitest';
import { RADIUS, type Body, type Party } from '../body.js';
import { HOLDER_SPEED, fuseTicks, type Live } from '../games/bomb.js';
import { LOW } from '../games/rope.js';
import { SHAKE, tileAt } from '../games/tiles.js';
import {
  COUNT_TICKS,
  GAMES,
  INTRO_TICKS,
  SCORED_TICKS,
  SKIP_AFTER,
  createParty,
  leave,
  pointsFor,
  skipIntro,
  stepParty,
} from '../rules.js';
import {
  GAME_KEYS,
  NO_INPUT,
  TICK_HZ,
  TRAY,
  type PartyConfig,
  type PartyEvent,
  type PartyGameKey,
  type PartyInput,
} from '../types.js';

type Inputs = Record<number, Partial<PartyInput>>;
type Kind<K extends PartyEvent['kind']> = Extract<PartyEvent, { kind: K }>;

function make(n = 2, config: Partial<PartyConfig> = {}): Party {
  return createParty({
    mode: 'versus',
    seed: 1,
    entrants: Array.from({ length: n }, (_, i) => ({ id: i + 1, key: 'bolt', cpu: false })),
    ...config,
  }) as Party;
}

/** In 'play' of the named game. */
function playing(key: PartyGameKey, n = 2): Party {
  const state = make(n);
  (state.order as PartyGameKey[])[0] = key;
  state.game = GAMES[key].setup(state);
  state.left = GAMES[key].seconds * TICK_HZ;
  while (state.phase !== 'play') stepParty(state, new Map());
  return state;
}

function run(state: Party, ticks: number, inputs: Inputs = {}): PartyEvent[] {
  const map = new Map(Object.entries(inputs).map(([id, i]) => [Number(id), { ...NO_INPUT, ...i }]));
  const events: PartyEvent[] = [];
  for (let i = 0; i < ticks; i += 1) events.push(...stepParty(state, map));
  return events;
}

function of<K extends PartyEvent['kind']>(events: PartyEvent[], kind: K): Kind<K>[] {
  return events.filter((e): e is Kind<K> => e.kind === kind);
}

const one = (state: Party, id = 1): Body => state.runners.find((r) => r.id === id)!;

function put(state: Party, id: number, x: number, z: number): Body {
  return Object.assign(one(state, id), { x, z, y: 0, vx: 0, vy: 0, vz: 0, grounded: true });
}

/** Runs to the end of the round, or fails after `limit` ticks. */
function finish(state: Party, limit = 70 * TICK_HZ): PartyEvent[] {
  const events: PartyEvent[] = [];
  for (let i = 0; i < limit && state.phase === 'play'; i += 1) events.push(...stepParty(state, new Map()));
  expect(state.phase).toBe('scored');
  return events;
}

describe('flow', () => {
  it('draws five different games, the same from the same seed', () => {
    const orders = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => make(2, { seed }).order.join());
    for (const order of orders) expect(new Set(order.split(',')).size).toBe(5);
    expect(new Set(orders).size).toBeGreaterThan(1);
    expect(make(2, { seed: 3 }).order).toEqual(make(2, { seed: 3 }).order);
    const long = make(2, { rounds: 14 }).order;
    expect(long).toHaveLength(14);
    long.forEach((key, i) => expect(key).not.toBe(long[i + 1]));
  });

  it('starts everybody evenly on a ring, facing the middle, for any number', () => {
    for (let n = 1; n <= 10; n += 1) {
      const state = make(n);
      const radius = Math.hypot(state.runners[0]!.x, state.runners[0]!.z);
      state.runners.forEach((r, i) => {
        expect(Math.hypot(r.x, r.z)).toBeCloseTo(radius);
        expect(Math.cos(r.facing) * r.x + Math.sin(r.facing) * r.z).toBeLessThan(0);
        const next = state.runners[(i + 1) % n]!;
        if (n > 1) expect(Math.hypot(r.x - next.x, r.z - next.z)).toBeCloseTo(2 * radius * Math.sin(Math.PI / n));
      });
    }
  });

  it('goes intro, count, play, scored, then the podium', () => {
    const state = make(3);
    const seen: string[] = [];
    const events: PartyEvent[] = [];
    for (let i = 0; i < 60 * 600 && state.phase !== 'over'; i += 1) {
      if (seen[seen.length - 1] !== state.phase) seen.push(state.phase);
      events.push(...stepParty(state, new Map()));
    }
    expect(seen).toEqual(Array(5).fill(['intro', 'count', 'play', 'scored']).flat());
    expect(of(events, 'round').map((e) => [e.round, e.last])).toEqual([0, 1, 2, 3, 4].map((i) => [i, i === 4]));
    expect(of(events, 'count').slice(0, 3).map((e) => e.n)).toEqual([3, 2, 1]);
    expect(of(events, 'over')).toHaveLength(1);
    expect(run(state, 100)).toEqual([]);
  });

  it('lets the intro be skipped, but not at once', () => {
    const state = make();
    run(state, SKIP_AFTER - 1);
    skipIntro(state);
    run(state, 2);
    expect(state.phase).toBe('intro');
    skipIntro(state);
    run(state, 1);
    expect(state.phase).toBe('count');
    expect(SKIP_AFTER).toBeLessThan(INTRO_TICKS);
  });

  it('keeps everybody still through the countdown', () => {
    const state = make();
    while (state.phase !== 'count') stepParty(state, new Map());
    const before = state.runners.map((r) => [r.x, r.z]);
    run(state, COUNT_TICKS - 1, { 1: { x: 1, jump: true, push: true } });
    expect(state.runners.map((r) => [r.x, r.z])).toEqual(before);
  });
});

describe('points', () => {
  it('rewards the winner clearly and nobody with nothing, for 2 to 10', () => {
    for (let n = 2; n <= 10; n += 1) {
      const table = Array.from({ length: n }, (_, i) => pointsFor(i + 1, n));
      expect(table[n - 1]).toBeGreaterThan(0);
      expect(table[0]! - table[1]!).toBeGreaterThanOrEqual(3);
      table.slice(1).forEach((p, i) => expect(p).toBeLessThan(table[i]!));
    }
    expect([1, 2, 3, 10].map((p) => pointsFor(p, 10))).toEqual([13, 10, 8, 1]);
  });

  it('shares the better place on a tie, and doubles the last round', () => {
    for (const round of [0, 4]) {
      const state = playing('paint', 4);
      state.round = round;
      [7, 9, 9, 2].forEach((count, i) => (state.runners[i]!.count = count));
      state.runners.forEach((r, i) => put(state, r.id, i * 3 - 4, 0));
      state.left = 1;
      if (state.game.key === 'paint') for (const cell of state.game.cells) cell.owner = 99;
      run(state, 1);
      const double = round === 4 ? 2 : 1;
      // The last tick paints one cell under each.
      expect(state.runners.map((r) => r.place)).toEqual([3, 1, 1, 4]);
      expect(state.runners.map((r) => r.won)).toEqual([2, 7, 7, 1].map((p) => p * double));
    }
  });

  it('orders the podium by total, then rounds won, then the last round', () => {
    const state = playing('coins', 4);
    state.round = 4;
    state.phase = 'scored';
    const set = [
      [20, 1, 4],
      [20, 2, 2],
      [20, 1, 6],
      [20, 1, 6],
    ] as const;
    set.forEach(([total, wins, won], i) => Object.assign(state.runners[i]!, { total, wins, won }));
    run(state, SCORED_TICKS);
    expect(state.phase).toBe('over');
    expect(state.runners.map((r) => r.place)).toEqual([4, 1, 2, 2]);
  });

  it('puts whoever lasted longer ahead, and survivors first together', () => {
    const state = playing('sumo', 4);
    state.runners.forEach((r, i) => put(state, r.id, i - 2, 0));
    put(state, 1, 12, 0);
    run(state, 30);
    put(state, 2, -12, 0);
    run(state, 30);
    state.left = 1;
    run(state, 1);
    expect(state.runners.map((r) => r.place)).toEqual([4, 3, 1, 1]);
  });
});

describe('body', () => {
  it('jumps about a metre and a half for about 0.6 s, to about 6 m/s', () => {
    const state = playing('paint', 1);
    put(state, 1, -5, 0);
    let top = 0;
    const events: PartyEvent[] = [];
    for (let i = 0; i < 60; i += 1) {
      events.push(...run(state, 1, { 1: { jump: i === 0 } }));
      top = Math.max(top, one(state).y);
    }
    expect(top).toBeGreaterThan(1.35);
    expect(top).toBeLessThan(1.6);
    expect(of(events, 'land')).toHaveLength(1);
    run(state, 30, { 1: { x: 1 } });
    expect(one(state).vx).toBeCloseTo(6);
    run(state, 30, { 1: { x: Number.NaN, z: 50 } });
    expect(Math.hypot(one(state).vx, one(state).vz)).toBeCloseTo(6);
    run(state, 300, { 1: { z: 1 } });
    expect(Math.hypot(one(state).x, one(state).z)).toBeLessThanOrEqual(TRAY - RADIUS + 1e-6);
  });

  it('lands a lunge once, knocks back, stuns, and will not chain', () => {
    const state = playing('paint', 2);
    put(state, 1, 0, 0).facing = 0;
    put(state, 2, 1, 0);
    const events = run(state, 1, { 1: { push: true } });
    events.push(...run(state, 45));
    expect(of(events, 'bump')).toHaveLength(1);
    const slid = one(state, 2).x - 1;
    expect(slid).toBeGreaterThan(1.5);
    expect(slid).toBeLessThan(3.3);

    put(state, 1, 0, 0).facing = 0;
    put(state, 2, 1, 0);
    one(state).cool = 0;
    expect(of(run(state, 12, { 1: { push: true } }), 'bump')).toEqual([]);
    expect(of(run(state, 1, { 1: { push: true } }), 'lunge')).toEqual([]);
  });

  it('misses somebody who jumped over it', () => {
    const state = playing('paint', 2);
    put(state, 1, 0, 0).facing = 0;
    Object.assign(put(state, 2, 1, 0), { y: 1.3, grounded: false });
    expect(of(run(state, 4, { 1: { push: true } }), 'bump')).toEqual([]);
  });

  it('never leaves ten bodies overlapping, even heaped on one spot', () => {
    for (const key of GAME_KEYS) {
      const state = playing(key, 10);
      state.runners.forEach((r) => put(state, r.id, 2, 2));
      const towards = Object.fromEntries(state.runners.map((r) => [r.id, { x: 0.3, z: 0.3 }]));
      run(state, 20, towards);
      const here = state.runners.filter((r) => !r.out);
      for (const a of here) {
        expect(Number.isFinite(a.x + a.y + a.z + a.vx + a.vy + a.vz)).toBe(true);
        for (const b of here) {
          if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(2 * RADIUS - 0.12);
        }
      }
    }
  });
});

describe('tiles', () => {
  it('drops the tile under somebody standing still, and they fall out', () => {
    const state = playing('tiles', 2);
    const spot = tileAt(one(state).x, one(state).z);
    const events = run(state, 4 * SHAKE);
    expect(of(events, 'drop').map((e) => e.tile)).toContain(spot);
    expect(of(events, 'out').map((e) => e.id).sort()).toEqual([1, 2]);
  });

  it('wears nothing under somebody in the air', () => {
    const state = playing('tiles', 2);
    if (state.game.key !== 'tiles') return;
    const tile = state.game.tiles[tileAt(one(state).x, one(state).z)]!;
    run(state, 12);
    const left = tile.left;
    run(state, 30, { 1: { jump: true } });
    expect(tile.left).toBe(left);
  });

  it('has floor wherever a body can stand', () => {
    for (let r = 0; r <= TRAY - RADIUS; r += 0.25) {
      for (let a = 0; a < 7; a += 0.05) expect(tileAt(Math.cos(a) * r, Math.sin(a) * r)).toBeGreaterThanOrEqual(0);
    }
  });

  it('gives way by itself in the end', () => {
    const state = playing('tiles', 2);
    if (state.game.key !== 'tiles') return;
    for (let i = 0; i < 45 * TICK_HZ && state.phase === 'play'; i += 1) {
      for (const r of state.runners) Object.assign(r, { y: 0.01, vy: 0, grounded: false });
      stepParty(state, new Map());
    }
    expect(state.game.tiles.every((t) => t.mood === 'gone')).toBe(true);
  });
});

describe('bomb', () => {
  const bombs = (state: Party): Live[] => (state.game.key === 'bomb' ? (state.game.bombs as Live[]) : []);

  it('gives one to every four still in, on a fuse from 12 s down to 6', () => {
    expect([0, 1, 2, 3, 9].map((w) => fuseTicks(w) / TICK_HZ)).toEqual([12, 10, 8, 6, 6]);
    for (const [n, count] of [[1, 0], [2, 1], [4, 1], [5, 2], [10, 3]] as const) {
      const state = playing('bomb', n);
      if (n === 1) continue;
      run(state, 1);
      expect(bombs(state)).toHaveLength(count);
    }
  });

  it('passes by touch, not straight back, and blows up its holder', () => {
    const state = playing('bomb', 3);
    run(state, 1);
    const b = bombs(state)[0]!;
    const from = b.holder;
    const [to, third] = state.runners.filter((r) => r.id !== from).map((r) => r.id) as [number, number];
    put(state, from, 0, 0);
    put(state, to, 0.95, 0);
    put(state, third, -6, 0);
    b.lock = 0;
    expect(of(run(state, 1), 'pass')).toEqual([{ kind: 'pass', from, to }]);
    expect(of(run(state, 60), 'pass')).toEqual([]);
    expect(HOLDER_SPEED).toBeGreaterThan(6);
    b.left = 1;
    const events = run(state, 1);
    expect(of(events, 'boom')[0]!.id).toBe(to);
    expect(one(state, to).out).toBe(true);
  });

  it('ends with one left', () => {
    const state = playing('bomb', 10);
    finish(state);
    expect(state.runners.filter((r) => !r.out)).toHaveLength(1);
  });
});

describe('sumo', () => {
  it('warns, then shrinks, and credits whoever pushed', () => {
    const state = playing('sumo', 2);
    if (state.game.key !== 'sumo') return;
    put(state, 1, 0, 0);
    put(state, 2, 0, 2);
    const start = state.game.radius;
    run(state, 8 * TICK_HZ + 2);
    expect(state.game.warn).toBeGreaterThan(0);
    expect(state.game.next).toBeLessThan(start);
    expect(of(run(state, 2 * TICK_HZ), 'shrink')).toHaveLength(1);

    put(state, 1, state.game.radius - 1.4, 0).facing = 0;
    put(state, 2, state.game.radius - 0.4, 0);
    const events = run(state, 1, { 1: { push: true } });
    events.push(...run(state, 90));
    expect(of(events, 'out')).toEqual([{ kind: 'out', id: 2, by: 1 }]);
    expect(state.phase).toBe('scored');
  });

  it('ends by the clock if nobody goes near the edge', () => {
    const state = playing('sumo', 2);
    put(state, 1, -0.5, 0);
    put(state, 2, 0.5, 0);
    finish(state);
    expect(state.left).toBe(0);
  });
});

describe('coins', () => {
  it('rains, is picked up, and spills when its owner is knocked', () => {
    const state = playing('coins', 2);
    run(state, 3 * TICK_HZ);
    if (state.game.key !== 'coins') return;
    expect(state.game.coins.length).toBeGreaterThan(5);
    put(state, 1, 0, 0).facing = 0;
    put(state, 2, 1, 0).count = 5;
    one(state).cool = 0;
    const events = run(state, 2, { 1: { push: true } });
    expect(of(events, 'spill')).toEqual([{ kind: 'spill', id: 2, count: 3 }]);
    expect(one(state, 2).count).toBe(2);
    finish(state);
    expect(state.left).toBe(0);
  });
});

describe('rope', () => {
  it('knocks a runner over once, then out', () => {
    const state = playing('rope', 3);
    const events = finish(state);
    // Nobody jumps here: two are caught twice, and the third once before it is alone.
    const outs = of(events, 'out');
    expect(outs).toHaveLength(2);
    for (const out of outs) expect(of(events, 'whack').filter((w) => w.id === out.id)).toHaveLength(2);
  });

  it('is cleared by jumping in time', () => {
    const state = playing('rope', 1);
    if (state.game.key !== 'rope') return;
    const low = state.game.bars[0]!;
    low.ghost = 0;
    put(state, 1, 5, 0);
    low.angle = -0.5;
    let whacks = 0;
    for (let i = 0; i < 200; i += 1) {
      // Radians until the bar arrives at angle 0, in ticks of its speed.
      const ahead = ((-low.angle * Math.sign(low.speed || 1)) % Math.PI + Math.PI) % Math.PI;
      const due = low.speed !== 0 && ahead / Math.abs(low.speed) < 10;
      whacks += of(run(state, 1, { 1: { jump: due } }), 'whack').length;
    }
    expect(low.height).toBe(LOW);
    expect(whacks).toBe(0);
  });

  it('always ends inside 45 s, even for somebody never hit before', () => {
    const state = playing('rope', 2);
    for (let i = 0; i <= 45 * TICK_HZ && state.phase === 'play'; i += 1) {
      if (state.game.key === 'rope') for (const bar of state.game.bars) bar.ghost = 9;
      stepParty(state, new Map());
    }
    expect(state.phase).toBe('scored');
    expect(state.runners.map((r) => r.place)).toEqual([1, 1]);
  });
});

describe('paint', () => {
  it('colours what is walked on and what is lunged over, and counts it', () => {
    const state = playing('paint', 2);
    put(state, 1, -5, -3);
    put(state, 2, 5, 3);
    run(state, 40, { 1: { x: 1 } });
    if (state.game.key !== 'paint') return;
    const owned = (id: number): number => (state.game.key === 'paint' ? state.game.cells.filter((c) => c.owner === id).length : 0);
    expect(one(state).count).toBeGreaterThan(2);
    expect(one(state).count).toBe(owned(1));
    const before = owned(1);
    run(state, 12, { 1: { x: 1, push: true, jump: true } });
    expect(owned(1)).toBeGreaterThan(before);
    finish(state);
    expect(one(state).place).toBe(1);
  });
});

describe('practice', () => {
  it('repeats one game for ever, scores nothing and brings the fallen back', () => {
    const state = make(1, { mode: 'practice' });
    expect(state.order).toEqual(['tiles']);
    const events = run(state, 100 * TICK_HZ);
    expect(of(events, 'out').length).toBeGreaterThan(3);
    expect(of(events, 'scored').length).toBeGreaterThan(1);
    expect(of(events, 'over')).toEqual([]);
    expect(state.round).toBe(0);
    expect(one(state).total).toBe(0);
  });

  it('works for every game alone', () => {
    for (const only of GAME_KEYS) {
      const state = make(1, { mode: 'practice', only });
      run(state, 100 * TICK_HZ, { 1: { x: 0.2 } });
      expect(state.game.key).toBe(only);
      expect(Number.isFinite(one(state).x + one(state).y + one(state).z)).toBe(true);
    }
  });
});

describe('a floor coming apart by itself', () => {
  it('does not give a worn tile more time', () => {
    const state = playing('tiles', 2);
    if (state.game.key !== 'tiles') return;
    for (const tile of state.game.tiles) Object.assign(tile, { mood: 'shaking', left: 5 });
    state.clock = 25 * TICK_HZ;
    run(state, 60);
    expect(Math.max(...state.game.tiles.map((tile) => tile.left))).toBeLessThanOrEqual(5);
    expect(state.game.tiles.some((tile) => tile.mood === 'gone')).toBe(true);
  });
});

describe('leave', () => {
  it('puts them out of a round under way; in every other phase a bot plays on', () => {
    for (const phase of ['intro', 'count', 'play', 'scored', 'over'] as const) {
      const state = make(3);
      for (let i = 0; i < 60 * 600 && state.phase !== phase; i += 1) stepParty(state, new Map());
      const wasOut = one(state).out;
      leave(state, 1);
      leave(state, 1);
      leave(state, 99);
      expect(one(state).cpu).toBe(true);
      expect(one(state).out).toBe(phase === 'play' ? true : wasOut);
      const events = run(state, 1);
      expect(of(events, 'out')).toEqual(phase === 'play' && !wasOut ? [{ kind: 'out', id: 1, by: null }] : []);
      if (phase === 'over') continue;
      for (let i = 0; i < 60 * 100 && !(state.round > 0 && state.phase === 'play'); i += 1) run(state, 1);
      if (state.round > 0) expect(one(state).out).toBe(false);
    }
  });

  it('does not hand a bomb to the last one standing', () => {
    const state = playing('bomb', 2);
    run(state, 60);
    if (state.game.key !== 'bomb') return;
    const bomb = state.game.bombs[0] as Live;
    bomb.left = 1;
    const winner = bomb.holder === 1 ? 2 : 1;
    leave(state, bomb.holder);
    const events = run(state, 1);
    expect(of(events, 'boom')).toEqual([]);
    expect(state.phase).toBe('scored');
    expect(state.runners.find((r) => r.id === winner)).toMatchObject({ out: false, place: 1 });
  });

  it('hands on the bomb of somebody who leaves', () => {
    const state = playing('bomb', 4);
    run(state, 1);
    if (state.game.key !== 'bomb') return;
    const holder = state.game.bombs[0]!.holder;
    leave(state, holder);
    run(state, 1);
    expect(state.game.bombs).toHaveLength(1);
    expect(state.game.bombs[0]!.holder).not.toBe(holder);
  });
});
