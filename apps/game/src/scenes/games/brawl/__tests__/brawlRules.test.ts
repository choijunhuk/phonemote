import { describe, expect, it } from 'vitest';
import { DIZZY_TICKS, createBrawl, moveData, stepBrawl } from '../rules.js';
import { DESK, ROSTER } from '../roster.js';
import {
  NO_INPUT,
  type BrawlConfig,
  type BrawlEvent,
  type BrawlState,
  type Fighter,
  type FighterKey,
  type MoveKey,
  type PadInput,
} from '../types.js';

type Kind<K extends BrawlEvent['kind']> = Extract<BrawlEvent, { kind: K }>;

const pad = (part: Partial<PadInput> = {}): PadInput => ({ ...NO_INPUT, ...part });

function start(
  keys: readonly FighterKey[] = ['bolt', 'bolt'],
  config: Partial<BrawlConfig> = {},
): BrawlState {
  const state = createBrawl({
    // A fight of one is over at once, so a body on its own practises.
    mode: keys.length === 1 ? 'practice' : 'versus',
    seed: 1,
    stocks: 3,
    timeLimit: 60 * 600,
    entrants: keys.map((key, i) => ({ id: i + 1, key, cpu: false })),
    ...config,
  });
  while (state.phase === 'countdown') stepBrawl(state, new Map());
  return state;
}

const one = (state: BrawlState, id = 1): Fighter => state.fighters.find((f) => f.id === id)!;

/** Steps `ticks` times with player 1 (and 2) doing what the callbacks say. */
function run(
  state: BrawlState,
  ticks: number,
  first: (i: number) => PadInput = () => NO_INPUT,
  second: (i: number) => PadInput = () => NO_INPUT,
): BrawlEvent[] {
  const events: BrawlEvent[] = [];
  for (let i = 0; i < ticks; i += 1) {
    events.push(
      ...stepBrawl(
        state,
        new Map([
          [1, first(i)],
          [2, second(i)],
        ]),
      ),
    );
  }
  return events;
}

function of<K extends BrawlEvent['kind']>(events: BrawlEvent[], kind: K): Kind<K>[] {
  return events.filter((e): e is Kind<K> => e.kind === kind);
}

function put(f: Fighter, x: number, y: number, grounded = y === 0): void {
  f.x = x;
  f.y = y;
  f.vx = 0;
  f.vy = 0;
  f.grounded = grounded;
  f.action = grounded ? 'idle' : 'fall';
}

/** Far apart, so nothing touches unless a test says so. */
function alone(state: BrawlState): void {
  state.fighters.forEach((f, i) => {
    if (i > 0) put(f, -6 + i, 0);
  });
}

describe('phases', () => {
  it('counts down, ignores input, then fights', () => {
    const state = createBrawl(start().config);
    const events = run(state, 180, () => pad({ x: 1, jump: true }));
    expect(of(events, 'count').map((e) => e.value)).toEqual([3, 2, 1]);
    expect(of(events, 'go')).toHaveLength(1);
    expect(of(events, 'jump')).toHaveLength(0);
    expect(state.phase).toBe('fight');
  });

  it('is deterministic', () => {
    const play = () => {
      const state = start(['bolt', 'pepper']);
      const events = run(
        state,
        900,
        (i) => pad({ x: i % 90 < 45 ? 1 : -1, jump: i % 50 === 0, attack: i % 23 === 0 }),
        (i) => pad({ x: i % 70 < 35 ? -1 : 1, smash: i % 80 < 30, attack: i % 31 === 0 }),
      );
      return { state, events };
    };
    expect(play()).toEqual(play());
  });
});

describe('the stage', () => {
  it.each(DESK.platforms.map((p, i) => [i, p] as const))('is stood on: platform %i', (_, p) => {
    const state = start(['bolt']);
    put(one(state), p.x, p.y + 1, false);
    run(state, 60);
    expect(one(state).grounded).toBe(true);
    expect(one(state).y).toBe(p.y);
  });

  it('lets a jump through a thin platform from below, and down drops back through', () => {
    const state = start(['bolt']);
    put(one(state), 4.3, 0);
    run(state, 60, (i) => pad({ jump: i === 0 }));
    expect(one(state).y).toBe(2.5);
    run(state, 60, () => pad({ y: -1 }));
    expect(one(state).y).toBe(0);
  });

  it('does not drop through the main platform', () => {
    const state = start(['bolt']);
    run(state, 60, () => pad({ y: -1 }));
    expect(one(state).grounded).toBe(true);
  });

  it('pushes a body out of the side of the slab', () => {
    const state = start(['bolt']);
    const f = one(state);
    put(f, 8.2, -0.2, false);
    const wall = 7.5 + ROSTER.bolt.width / 2;
    for (let i = 0; i < 20; i += 1) {
      run(state, 1, () => pad({ x: -1, y: -1 }));
      if (f.y < 0 && f.y > -1) expect(f.x).toBeGreaterThanOrEqual(wall - 1e-9);
    }
  });
});

describe('jumping', () => {
  it('has one ground jump and one air jump until landing', () => {
    const state = start(['bolt']);
    const events = run(state, 40, (i) => pad({ jump: i % 10 === 0 }));
    expect(of(events, 'jump').map((e) => e.air)).toEqual([false, true]);
    run(state, 200);
    expect(of(run(state, 1, () => pad({ jump: true })), 'jump')).toHaveLength(1);
  });

  it('forgives a jump a moment after walking off', () => {
    const state = start(['bolt']);
    const f = one(state);
    put(f, 7.4, 0);
    while (f.grounded) run(state, 1, () => pad({ x: 1 }));
    run(state, 3);
    const [jump] = of(run(state, 1, () => pad({ jump: true })), 'jump');
    expect(jump?.air).toBe(false);
    expect(f.jumpsLeft).toBe(1);
  });

  it('counts the ground jump as gone after walking off', () => {
    const state = start(['bolt']);
    const f = one(state);
    put(f, 7.4, 0);
    while (f.grounded) run(state, 1, () => pad({ x: 1 }));
    run(state, 8, () => pad({ x: 1 }));
    expect(f.action).toBe('fall');
    expect(f.jumpsLeft).toBe(1);
  });

  it('remembers a press made just before landing', () => {
    const state = start(['bolt']);
    const f = one(state);
    put(f, 0, 0.4, false);
    f.vy = -6;
    f.jumpsLeft = 0;
    const events = run(state, 8, (i) => pad({ jump: i === 0 }));
    expect(of(events, 'jump')).toHaveLength(1);
  });
});

describe('the ledge', () => {
  function falling(state: BrawlState, id: number, side: 1 | -1 = 1): Fighter {
    const f = one(state, id);
    put(f, side * 8.2, -0.2, false);
    f.vy = -2;
    f.jumpsLeft = 0;
    f.recoveryLeft = false;
    return f;
  }

  it('is grabbed, refreshes jumps, protects once, and lets go after a while', () => {
    const state = start(['bolt']);
    const f = falling(state, 1);
    expect(of(run(state, 2), 'ledge')).toHaveLength(1);
    expect(f.action).toBe('ledge');
    expect(f.jumpsLeft).toBe(2);
    expect(f.recoveryLeft).toBe(true);
    expect(f.invulnerable).toBeGreaterThan(30);
    run(state, 185);
    expect(f.action).not.toBe('ledge');
    // Regrabbing before landing gives no protection.
    run(state, 30);
    put(f, 8.2, -0.2, false);
    run(state, 2);
    expect(f.action).toBe('ledge');
    expect(f.invulnerable).toBe(0);
  });

  it.each([
    ['jump', pad({ jump: true })],
    ['up', pad({ y: 1 })],
    ['towards the stage', pad({ x: -1 })],
  ] as const)('is left by %s, onto the stage', (_, input) => {
    const state = start(['bolt']);
    const f = falling(state, 1);
    run(state, 20);
    run(state, 1, () => input);
    run(state, 90);
    expect(f.grounded).toBe(true);
    expect(f.y).toBe(0);
    expect(Math.abs(f.x)).toBeLessThan(7.5);
  });

  it('is dropped by holding down', () => {
    const state = start(['bolt']);
    const f = falling(state, 1);
    run(state, 20);
    run(state, 10, () => pad({ y: -1 }));
    expect(f.action).toBe('fall');
    expect(f.y).toBeLessThan(-1.5);
  });

  it('holds one body: the newcomer knocks the old one off', () => {
    const state = start();
    const first = falling(state, 1);
    put(one(state, 2), 0, 0);
    run(state, 20);
    falling(state, 2);
    run(state, 2);
    expect(one(state, 2).action).toBe('ledge');
    expect(first.action).not.toBe('ledge');
  });
});

describe('recovery', () => {
  const smashEveryOther = (i: number): PadInput => pad({ smash: i % 30 === 0 });

  it('leaps once per airtime, and a hit gives it back', () => {
    const state = start(['bolt']);
    const f = one(state);
    put(f, 0, 6, false);
    const events = run(state, 45, smashEveryOther);
    expect(of(events, 'swing').map((e) => e.move)).toEqual(['recovery']);
    expect(f.recoveryLeft).toBe(false);
    // Nothing else until landing.
    expect(of(run(state, 5, () => pad({ attack: true })), 'swing')).toHaveLength(0);

    const two = start();
    const hurt = one(two, 2);
    put(one(two), 0, 0);
    put(hurt, 1.2, 0);
    hurt.recoveryLeft = false;
    run(two, 20, (i) => pad({ attack: i === 0 }));
    expect(hurt.recoveryLeft).toBe(true);
  });

  it('goes where the stick points, or straight up', () => {
    const go = (input: Partial<PadInput>) => {
      const state = start(['bolt']);
      put(one(state), 0, 6, false);
      run(state, 10, (i) => pad({ ...input, smash: i === 0 }));
      return one(state);
    };
    expect(go({}).x).toBeCloseTo(0);
    expect(go({}).y).toBeGreaterThan(7);
    expect(go({ x: 1 }).x).toBeGreaterThan(1);
  });
});

/** How to press each move, and whether it starts in the air. */
const PRESS: Record<MoveKey, { air: boolean; input: (i: number) => PadInput }> = {
  jab: { air: false, input: (i) => pad({ attack: i === 0 }) },
  side: { air: false, input: (i) => pad({ attack: i === 0, x: i === 0 ? 1 : 0 }) },
  up: { air: false, input: (i) => pad({ attack: i === 0, y: i === 0 ? 1 : 0 }) },
  down: { air: false, input: (i) => pad({ attack: i === 0, y: i === 0 ? -1 : 0 }) },
  air: { air: true, input: (i) => pad({ attack: i === 0 }) },
  airUp: { air: true, input: (i) => pad({ attack: i === 0, y: i === 0 ? 1 : 0 }) },
  airDown: { air: true, input: (i) => pad({ attack: i === 0, y: i === 0 ? -1 : 0 }) },
  smashSide: { air: false, input: (i) => pad({ smash: i < 2 }) },
  smashUp: { air: false, input: (i) => pad({ smash: i < 2, y: i <= 2 ? 1 : 0 }) },
  smashDown: { air: false, input: (i) => pad({ smash: i < 2, y: i <= 2 ? -1 : 0 }) },
  recovery: { air: true, input: (i) => pad({ smash: i === 0 }) },
};

/** Target offsets from the attacker (facing right): where it must hit and must miss. */
const AIM: Record<MoveKey, { hits: [number, number][]; misses: [number, number][] }> = {
  jab: { hits: [[1.2, 0]], misses: [[-1.2, 0]] },
  side: { hits: [[1.5, 0]], misses: [[-1.5, 0]] },
  down: { hits: [[1.3, 0]], misses: [[-1.3, 0]] },
  smashSide: { hits: [[1.7, 0]], misses: [[-1.7, 0]] },
  up: { hits: [[0.2, 1.8]], misses: [[0.2, -2]] },
  airUp: { hits: [[0.1, 1.8]], misses: [[0.1, -2]] },
  smashUp: { hits: [[0.2, 2]], misses: [[0.2, -2]] },
  airDown: { hits: [[0.3, -1.6]], misses: [[0.3, 1.9]] },
  air: { hits: [[1.2, 0], [-1.2, 0]], misses: [[3, 0]] },
  smashDown: { hits: [[1.5, 0], [-1.5, 0]], misses: [[3, 0]] },
  recovery: { hits: [[0.2, 2]], misses: [[0.2, -2.4]] },
};

describe('attacks', () => {
  function swing(key: MoveKey, dx: number, dy: number): Kind<'hit'>[] {
    const state = start();
    const { air } = PRESS[key];
    // Ground moves aimed up or down swing from the top platform.
    const y = air ? 8 : dy !== 0 ? 4.9 : 0;
    put(one(state), 0, y, !air);
    put(one(state, 2), dx, y + dy, !air && dy === 0);
    const events = run(state, 60, PRESS[key].input);
    expect(of(events, 'swing').map((e) => e.move)).toContain(key);
    return of(events, 'hit').filter((e) => e.by === 1);
  }

  it.each(Object.keys(AIM) as MoveKey[])('%s reaches where it should, once', (key) => {
    for (const [dx, dy] of AIM[key].hits) {
      const hits = swing(key, dx, dy);
      expect(hits).toHaveLength(1);
      expect(hits[0]?.move).toBe(key);
    }
    for (const [dx, dy] of AIM[key].misses) expect(swing(key, dx, dy)).toHaveLength(0);
  });

  it('exposes frame data for the view', () => {
    const jab = moveData('jab');
    expect(jab.startup).toBeLessThan(moveData('smashSide').startup);
    expect(jab.hitboxes.length).toBeGreaterThan(0);
  });

  it('sends a meteor down off stage and up off the floor', () => {
    const air = swing('airDown', 0.3, -1.6);
    expect(Math.sin(air[0]!.angle)).toBeLessThan(0);
    const state = start();
    put(one(state), 0, 1.4, false);
    put(one(state, 2), 0.4, 0);
    const [hit] = of(run(state, 20, PRESS.airDown.input), 'hit');
    expect(Math.sin(hit!.angle)).toBeGreaterThan(0);
  });

  it('trades when both land together', () => {
    const state = start();
    put(one(state), 0, 0);
    put(one(state, 2), 1.2, 0);
    one(state, 2).facing = -1;
    const events = run(state, 10, (i) => pad({ attack: i === 0 }), (i) => pad({ attack: i === 0 }));
    expect(of(events, 'hit').map((e) => e.id).sort()).toEqual([1, 2]);
  });
});

/** One hit on a standing bolt-shaped attacker's target; returns the event. */
function strike(
  how: 'jab' | 'side' | 'plain' | 'full',
  damage: number,
  at = 0,
  target: FighterKey = 'bolt',
): Kind<'hit'> {
  const state = start(['bolt', target]);
  put(one(state), at, 0);
  one(state).facing = 1;
  put(one(state, 2), at + 1.3, 0);
  one(state, 2).damage = damage;
  const input = {
    jab: PRESS.jab.input,
    side: PRESS.side.input,
    plain: PRESS.smashSide.input,
    full: (i: number) => pad({ smash: i < 70 }),
  }[how];
  const [hit] = of(run(state, 100, input), 'hit');
  return hit!;
}

/** The lowest damage before the hit at which it kills. */
function killsAt(how: 'jab' | 'side' | 'plain' | 'full', at = 0): number {
  for (let damage = 0; damage <= 400; damage += 1) if (strike(how, damage, at).lethal) return damage;
  return Infinity;
}

describe('launches', () => {
  it('grow with damage and shrink with weight', () => {
    expect(strike('side', 100).launch).toBeGreaterThan(strike('side', 20).launch);
    expect(strike('side', 100, 0, 'pepper').launch).toBeGreaterThan(strike('side', 100, 0, 'mochi').launch);
    expect(strike('jab', 0).launch).toBeLessThan(strike('full', 0).launch);
  });

  it('kill at the percentages the game is tuned for', () => {
    const measured = {
      fullCentre: killsAt('full'),
      fullNearEdge: killsAt('full', 4),
      unchargedCentre: killsAt('plain'),
      sideCentre: killsAt('side'),
      jab: killsAt('jab'),
    };
    console.log('KO percentages', measured);
    expect(measured.fullCentre).toBeGreaterThanOrEqual(80);
    expect(measured.fullCentre).toBeLessThanOrEqual(100);
    expect(measured.fullNearEdge).toBeGreaterThanOrEqual(55);
    expect(measured.fullNearEdge).toBeLessThanOrEqual(75);
    expect(measured.unchargedCentre).toBeGreaterThanOrEqual(112);
    expect(measured.unchargedCentre).toBeLessThanOrEqual(138);
    expect(measured.sideCentre).toBeGreaterThanOrEqual(155);
    expect(measured.sideCentre).toBeLessThanOrEqual(185);
    expect(measured.jab).toBe(Infinity);
  });

  it('predicts a KO that then happens', () => {
    const state = start();
    put(one(state), 0, 0);
    put(one(state, 2), 1.3, 0);
    one(state, 2).damage = 120;
    const events = run(state, 200, (i) => pad({ smash: i < 70 }));
    expect(of(events, 'hit')[0]?.lethal).toBe(true);
    expect(of(events, 'ko')[0]).toMatchObject({ id: 2, by: 1, side: 'right', stocksLeft: 2 });
  });

  it('bends a little with the stick', () => {
    const heading = (y: number) => {
      const state = start();
      put(one(state), 0, 0);
      put(one(state, 2), 1.3, 0);
      one(state, 2).damage = 60;
      const f = one(state, 2);
      run(state, 40, PRESS.side.input, () => pad({ y }));
      return Math.atan2(f.y, f.x - 1.3);
    };
    expect(heading(1)).toBeGreaterThan(heading(0));
    expect(heading(-1)).toBeLessThan(heading(0));
  });

  it('freezes both for the hitstop', () => {
    const state = start();
    const a = one(state);
    const b = one(state, 2);
    put(a, 0, 0);
    put(b, 1.3, 0);
    let hit = false;
    while (!hit) hit = of(run(state, 1, PRESS.side.input), 'hit').length > 0;
    const frozen = { a: [a.x, a.actionTick, a.moveProgress], b: [b.x, b.y, b.actionTick] };
    expect(a.hitstop).toBeGreaterThan(2);
    run(state, a.hitstop, () => pad({ x: 1 }));
    expect({ a: [a.x, a.actionTick, a.moveProgress], b: [b.x, b.y, b.actionTick] }).toEqual(frozen);
  });

  it('go stale when one move is repeated, down to a floor', () => {
    const state = start();
    const damages: number[] = [];
    for (let n = 0; n < 8; n += 1) {
      put(one(state), 0, 0);
      put(one(state, 2), 1.2, 0);
      one(state, 2).damage = 0;
      damages.push(...of(run(state, 60, PRESS.jab.input), 'hit').map((e) => e.damage));
    }
    expect(damages).toHaveLength(8);
    expect(damages[1]).toBeLessThan(damages[0]!);
    expect(damages[7]).toBeGreaterThanOrEqual(damages[0]! * 0.6 - 1e-9);
    expect(damages[7]).toBeLessThan(damages[0]! * 0.65);
  });
});

describe('smash and swing', () => {
  const smashed = (input: (i: number) => PadInput, air = false): Kind<'swing'> => {
    const state = start(['bolt']);
    if (air) put(one(state), 0, 6, false);
    const [swing] = of(run(state, 200, input), 'swing');
    return swing!;
  };

  it('charges while held and fires itself', () => {
    expect(smashed((i) => pad({ smash: i < 30 })).charge).toBeCloseTo(0.5, 1);
    expect(smashed(() => pad({ smash: true })).charge).toBe(1);
  });

  it('is stronger swung than let go', () => {
    const released = smashed((i) => pad({ smash: i < 20 }));
    const soft = smashed((i) => pad({ smash: i <= 20, swing: i === 20 ? 0.05 : null }));
    const hard = smashed((i) => pad({ smash: i <= 20, swing: i === 20 ? 1 : null }));
    expect(soft.charge).toBeGreaterThan(released.charge);
    expect(hard.charge).toBeGreaterThan(soft.charge);
  });

  it('takes a swing alone as an attack or a smash by its strength', () => {
    const once = (swing: number, part: Partial<PadInput> = {}) => (i: number) =>
      pad(i === 0 ? { swing, ...part } : {});
    expect(smashed(once(0.3)).move).toBe('jab');
    expect(smashed(once(0.3, { x: 1 })).move).toBe('side');
    expect(smashed(once(0.7))).toMatchObject({ move: 'smashSide', charge: 0.7 });
    expect(smashed(once(0.7, { y: 1 })).move).toBe('smashUp');
    expect(smashed(once(0.7, { y: -1 })).move).toBe('smashDown');
    expect(smashed(once(0.7, { y: 1 }), true).move).toBe('recovery');
    expect(smashed(once(0.7), true).move).toBe('air');
    expect(smashed(once(0.3, { y: 1 }), true).move).toBe('airUp');
  });
});

describe('shield', () => {
  const duel = () => {
    const state = start();
    put(one(state), 0, 0);
    put(one(state, 2), 1.3, 0);
    return state;
  };
  const held = () => pad({ shield: true });

  it('blocks, shrinks and refills', () => {
    const state = duel();
    const events = run(state, 30, PRESS.side.input, held);
    expect(of(events, 'shieldHit')).toHaveLength(1);
    expect(of(events, 'hit')).toHaveLength(0);
    expect(one(state, 2).damage).toBe(0);
    const low = one(state, 2).shield;
    expect(low).toBeLessThan(0.9);
    run(state, 120);
    expect(one(state, 2).shield).toBeGreaterThan(low);
  });

  it('breaks into dizziness that wears off', () => {
    const state = duel();
    const f = one(state, 2);
    f.shield = 0.1;
    expect(of(run(state, 30, PRESS.side.input, held), 'shieldBreak')).toHaveLength(1);
    expect(f.action).toBe('dizzy');
    run(state, DIZZY_TICKS);
    expect(f.action).toBe('idle');
    expect(f.shield).toBeGreaterThanOrEqual(0.4);
    expect(f.shield).toBeLessThan(0.5);
  });

  it('can be jumped out of', () => {
    const state = duel();
    run(state, 10, undefined, held);
    expect(of(run(state, 1, undefined, () => pad({ shield: true, jump: true })), 'jump')).toHaveLength(1);
  });
});

describe('stocks, credit and the end', () => {
  const throwOut = (state: BrawlState, id: number) => {
    put(one(state, id), 20, 0, false);
    return run(state, 1);
  };

  it('credits whoever hit last within five seconds', () => {
    const koAfter = (ticks: number) => {
      const state = start();
      put(one(state), 0, 0);
      put(one(state, 2), 1.2, 0);
      run(state, 20, PRESS.jab.input);
      run(state, ticks);
      return of(throwOut(state, 2), 'ko')[0]!.by;
    };
    expect(koAfter(100)).toBe(1);
    expect(koAfter(320)).toBeNull();
  });

  it('respawns above the stage, protected until it attacks', () => {
    const state = start();
    const f = one(state, 2);
    f.damage = 80;
    throwOut(state, 2);
    expect(f.action).toBe('gone');
    expect(of(run(state, 75), 'respawn')).toHaveLength(1);
    expect(f.damage).toBe(0);
    expect(f.y).toBeGreaterThan(5);
    expect(f.invulnerable).toBeGreaterThan(100);
    run(state, 2, undefined, () => pad({ attack: true }));
    expect(f.invulnerable).toBe(0);
  });

  it('places the last one standing first and earlier outs lower', () => {
    const state = start(['bolt', 'mochi', 'pepper'], { stocks: 1 });
    alone(state);
    throwOut(state, 3);
    const events = throwOut(state, 1);
    expect(of(events, 'finish')[0]?.winner).toBe(2);
    expect(state.fighters.map((f) => f.place)).toEqual([2, 1, 3]);
    expect(of(run(state, 130), 'over')).toHaveLength(1);
    expect(state.phase).toBe('over');
    expect(run(state, 5)).toEqual([]);
  });

  it('places two who go out together by what they dealt', () => {
    const state = start(['bolt', 'mochi', 'pepper', 'anchor'], { stocks: 1 });
    alone(state);
    one(state, 1).damageDealt = 200;
    one(state, 2).damageDealt = 10;
    for (const id of [1, 2]) put(one(state, id), 0, -100, false);
    expect(of(run(state, 1), 'ko')).toHaveLength(2);
    expect([one(state, 1).place, one(state, 2).place]).toEqual([3, 4]);
  });

  it('decides time-up by stocks, then damage', () => {
    const state = start(['bolt', 'bolt', 'bolt'], { timeLimit: 100 });
    one(state, 1).damage = 50;
    one(state, 2).damage = 10;
    one(state, 3).stocks = 2;
    const events = run(state, 100);
    expect(of(events, 'finish')[0]?.winner).toBe(2);
    expect(state.fighters.map((f) => f.place)).toEqual([2, 1, 3]);
  });

  it('never ends in practice and keeps the stocks', () => {
    const state = start(['bolt', 'bolt'], { mode: 'practice', timeLimit: 10, stocks: 1 });
    put(one(state), 0, 0);
    put(one(state, 2), 1.3, 0);
    run(state, 40, PRESS.side.input);
    expect(one(state, 2).lastLaunch).toBeGreaterThan(0);
    one(state, 2).damage = 160;
    throwOut(state, 2);
    run(state, 100);
    expect(state.phase).toBe('fight');
    expect(one(state, 2)).toMatchObject({ stocks: 1, damage: 0 });
  });
});
