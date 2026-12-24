import { describe, expect, it } from 'vitest';
import { FIGHTER_KEYS } from '../../brawl/types.js';
import { createDriverBot, driveInput } from '../bot.js';
import { BOX_TICKS, ROLL_TICKS, createRace, stepRace } from '../rules.js';
import { locate, sampleAt, trackOf } from '../track.js';
import {
  NO_KART_INPUT,
  TRACK_KEYS,
  type ItemKey,
  type Kart,
  type KartInput,
  type RaceConfig,
  type RaceEvent,
  type RaceState,
  type TrackKey,
} from '../types.js';

type Kind<K extends RaceEvent['kind']> = Extract<RaceEvent, { kind: K }>;
const pad = (part: Partial<KartInput> = {}): KartInput => ({ ...NO_KART_INPUT, ...part });
const of = <K extends RaceEvent['kind']>(events: RaceEvent[], kind: K): Kind<K>[] =>
  events.filter((e): e is Kind<K> => e.kind === kind);

function create(count: number, config: Partial<RaceConfig> = {}): RaceState {
  return createRace({
    mode: 'versus',
    track: 'desk',
    seed: 1,
    entrants: Array.from({ length: count }, (_, i) => ({ id: i + 1, key: FIGHTER_KEYS[i % 4]!, cpu: false })),
    ...config,
  });
}

function started(count: number, config: Partial<RaceConfig> = {}): RaceState {
  const state = create(count, config);
  while (state.phase === 'countdown') stepRace(state, new Map());
  // Past the rocket window, so a test's booster is a booster.
  for (let i = 0; i < 20; i += 1) stepRace(state, new Map());
  return state;
}

const one = (state: RaceState, id = 1): Kart => state.karts.find((k) => k.id === id)!;

/** Puts a kart on the road at a fraction of the lap, `offset` metres right. */
function put(state: RaceState, id: number, at: number, speed = 0, offset = 0): Kart {
  const track = trackOf(state.config.track);
  const index = Math.round((at * track.length) / track.step) % track.samples.length;
  const p = sampleAt(track, index);
  const k = one(state, id);
  Object.assign(k, {
    x: p.x - Math.cos(p.heading) * offset,
    y: p.y,
    z: p.z + Math.sin(p.heading) * offset,
    heading: p.heading,
    course: p.heading,
    speed,
    vx: Math.sin(p.heading) * speed,
    vz: Math.cos(p.heading) * speed,
    at: p.at,
    index,
    safeIndex: index,
    safeProgress: p.at,
    progress: p.at,
    lap: 0,
    grounded: true,
  });
  return k;
}

function run(state: RaceState, ticks: number, inputs: Record<number, Partial<KartInput>> = {}): RaceEvent[] {
  const map = new Map(Object.entries(inputs).map(([id, part]) => [Number(id), pad(part)]));
  const events: RaceEvent[] = [];
  for (let i = 0; i < ticks; i += 1) events.push(...stepRace(state, map));
  return events;
}

/** Player 1 driven by a bot, to take corners the tests need taken. */
function drive(state: RaceState, ticks: number, part: (k: Kart) => Partial<KartInput> = () => ({})): RaceEvent[] {
  const bot = createDriverBot(1, 1, 1);
  const events: RaceEvent[] = [];
  for (let i = 0; i < ticks; i += 1) {
    events.push(...stepRace(state, new Map([[1, { ...driveInput(bot, state), ...part(one(state)) }]])));
  }
  return events;
}

describe('start', () => {
  it('counts down on a two-column grid behind the line', () => {
    const state = create(6);
    for (const k of state.karts) {
      expect(k.lap).toBe(-1);
      expect(k.progress).toBeLessThan(0);
      expect(k.progress).toBeGreaterThan(-0.05);
    }
    const events = run(state, 180, { 1: { steer: 1 } });
    expect(of(events, 'count').map((e) => e.value)).toEqual([3, 2, 1]);
    expect(of(events, 'go')).toHaveLength(1);
    expect(one(state).speed).toBe(0);
  });

  it.each([
    [1, true],
    [12, true],
    [13, false],
  ])('gives a rocket start for boost %i ticks after go: %s', (tick, rocket) => {
    const state = create(1);
    run(state, 180);
    run(state, tick - 1);
    const events = run(state, 1, { 1: { boost: true } });
    expect(of(events, 'rocketStart').length > 0).toBe(rocket);
  });

  it('spins the wheels for pressing too soon', () => {
    const go = (early: boolean) => {
      const state = create(1);
      run(state, 170);
      run(state, 1, { 1: { boost: early } });
      run(state, 9);
      expect(of(run(state, 1, { 1: { boost: true } }), 'rocketStart').length).toBe(early ? 0 : 1);
      run(state, 30);
      return one(state).speed;
    };
    expect(go(true)).toBeLessThan(go(false) * 0.6);
  });
});

describe('driving', () => {
  it('steers right towards a smaller heading', () => {
    const state = started(1);
    const k = put(state, 1, 0.02, 15);
    const before = k.heading;
    run(state, 15, { 1: { steer: 1 } });
    expect(k.heading).toBeLessThan(before);
  });

  it('brakes, then reverses', () => {
    const state = started(1);
    put(state, 1, 0.02, 20);
    run(state, 90, { 1: { brake: true } });
    expect(one(state).speed).toBeLessThan(0);
  });

  it('drifts tighter into the corner and wider against it, and pays out on letting go', () => {
    const turned = (steer: number) => {
      const state = started(1);
      const k = put(state, 1, 0.02, 22, -5);
      const before = k.heading;
      run(state, 12, { 1: { steer: 1, drift: true } });
      run(state, 20, { 1: { steer, drift: true } });
      return before - k.heading;
    };
    expect(turned(1)).toBeGreaterThan(turned(-1) + 0.2);

    const state = started(1);
    const k = put(state, 1, 0.02, 22, -5);
    const events = run(state, 40, { 1: { steer: 0.35, drift: true } });
    expect(of(events, 'driftStart')).toHaveLength(1);
    expect(of(events, 'driftLevel').map((e) => e.level)).toEqual([1]);
    const end = run(state, 1);
    expect(of(end, 'driftEnd')[0]?.level).toBe(1);
    expect(of(end, 'boost')[0]?.from).toBe('drift');
    expect(k.boost).toBeGreaterThan(0);
    expect(k.gauge).toBeGreaterThan(0.2);
  });

  it('stores at most two boosters, and a booster is faster than flat out', () => {
    const state = started(1);
    const k = put(state, 1, 0.02, 22);
    for (let i = 0; i < 4; i += 1) {
      k.gauge = 1;
      run(state, 1);
    }
    expect(k.boosters).toBe(2);
    // A full gauge waits for room, so empty it before spending.
    k.gauge = 0;
    put(state, 1, 0.02, 24);
    run(state, 1, { 1: { boost: true } });
    run(state, 49);
    expect(k.speed).toBeGreaterThan(29);
    expect(k.boosters).toBe(1);
  });

  it.each(TRACK_KEYS)('slides along the rail on %s and never sticks to it', (track) => {
    for (const angle of [0.3, 1.57, 2.9]) {
      const state = started(1, { track });
      const k = put(state, 1, 0.02, 20);
      k.heading -= angle;
      (k as Kart & { course: number }).course = k.heading;
      for (let i = 0; i < 240; i += 1) {
        run(state, 1, { 1: { steer: 0 } });
        const here = locate(trackOf(track), k.x, k.z, -1);
        if (i < 30) expect(Math.abs(here.offset)).toBeLessThanOrEqual(here.width / 2);
      }
      expect(Math.abs(k.speed)).toBeGreaterThan(3);
    }
  });

  it('flies the gap at speed and falls in when slow, coming back safe', () => {
    const [gap] = trackOf('desk').def.gaps;
    const jump = (speed: number) => {
      const state = started(1);
      put(state, 1, gap!.from - 0.015, speed);
      const events = drive(state, 60, () => (speed < 10 ? { brake: k1(state).speed > speed } : {}));
      return { state, events };
    };
    const k1 = (state: RaceState) => one(state);
    const fast = jump(22);
    expect(of(fast.events, 'jump')).toHaveLength(1);
    expect(of(fast.events, 'land')).toHaveLength(1);
    expect(of(fast.events, 'fall')).toHaveLength(0);

    const state = started(1);
    // Past the kicker already: straight into the hole. The last safe spot is well back.
    put(state, 1, gap!.from - 0.002, 5);
    const track = trackOf('desk');
    Object.assign(one(state), {
      safeIndex: Math.round((gap!.from - 0.06) * track.samples.length),
      safeProgress: gap!.from - 0.06,
    });
    const events = run(state, 200);
    expect(of(events, 'fall')).toHaveLength(1);
    expect(of(events, 'respawn')).toHaveLength(1);
    expect(one(state).progress).toBeLessThan(gap!.from);
  });

  it('pushes the lighter kart further', () => {
    const state = started(2);
    // Seat 0 is bolt, seat 1 mochi.
    const a = put(state, 1, 0.02, 0, -0.5);
    const b = put(state, 2, 0.02, 0, 0.5);
    const before = [a.x, a.z, b.x, b.z];
    run(state, 1);
    expect(Math.hypot(a.x - before[0]!, a.z - before[1]!)).toBeGreaterThan(
      Math.hypot(b.x - before[2]!, b.z - before[3]!),
    );
  });
});

describe('laps', () => {
  it('cannot be farmed by going back and forth over the line', () => {
    const state = started(1);
    const k = put(state, 1, 0.99, 0);
    k.progress = 0.99;
    let laps = 0;
    for (let n = 0; n < 4; n += 1) {
      laps += of(drive(state, 60), 'lap').length;
      run(state, 200, { 1: { brake: true } });
    }
    expect(laps).toBeLessThanOrEqual(1);
    expect(k.lap).toBeLessThanOrEqual(1);
  });

  it('counts nothing for jumping ahead across the course', () => {
    const state = started(1);
    const k = put(state, 1, 0.1, 10);
    const far = sampleAt(trackOf('desk'), trackOf('desk').samples.length * 0.7);
    Object.assign(k, { x: far.x, y: far.y, z: far.z });
    run(state, 1);
    expect(k.progress).toBeLessThan(0.25);
  });

  it('flags driving the wrong way', () => {
    const state = started(1);
    const k = put(state, 1, 0.05, 10);
    k.heading += Math.PI;
    (k as Kart & { course: number }).course = k.heading;
    run(state, 60);
    expect(k.wrongWay).toBe(true);
  });
});

describe('items', () => {
  const give = (state: RaceState, id: number, item: ItemKey) => {
    one(state, id).item = item;
  };
  const use = (state: RaceState, id = 1) => run(state, 1, { [id]: { item: true } });

  it('come out of boxes that return, after a roulette, to suit the place', () => {
    const state = started(2);
    const box = state.boxes[0]!;
    const k = put(state, 1, trackOf('desk').def.itemRows[0]!, 0);
    put(state, 2, 0.02);
    Object.assign(k, { x: box.x, z: box.z });
    expect(of(run(state, 1), 'box')).toHaveLength(1);
    expect(box.gone).toBe(BOX_TICKS);
    const [ready] = of(run(state, ROLL_TICKS), 'itemReady');
    expect(k.item).toBe(ready?.item);
    put(state, 1, 0.6);
    run(state, BOX_TICKS);
    expect(box.gone).toBe(0);
  });

  it('give the leader defence and the last attack', () => {
    const seen = { first: new Set<ItemKey>(), last: new Set<ItemKey>() };
    for (let seed = 1; seed <= 80; seed += 1) {
      const state = started(3, { seed });
      put(state, 1, 0.3);
      put(state, 2, 0.2);
      put(state, 3, 0.1);
      run(state, 1);
      for (const id of [1, 3]) (one(state, id) as Kart).rolling = 1;
      for (const e of of(run(state, 1), 'itemReady')) seen[e.id === 1 ? 'first' : 'last'].add(e.item);
    }
    expect([...seen.first].sort()).toEqual(['bubble', 'jelly']);
    expect([...seen.last].sort()).toEqual(['cola', 'eraser', 'magnet', 'popup']);
  });

  it('cola speeds up and bubble lasts', () => {
    const state = started(1);
    put(state, 1, 0.02, 20);
    give(state, 1, 'cola');
    expect(of(use(state), 'boost')[0]?.from).toBe('cola');
    give(state, 1, 'bubble');
    use(state);
    expect(one(state).bubble).toBeGreaterThan(500);
    expect(one(state).item).toBeNull();
  });

  it('jelly spins whoever drives into it, once, then they are left alone', () => {
    const state = started(2);
    put(state, 1, 0.05, 0);
    put(state, 2, 0.02, 0);
    give(state, 1, 'jelly');
    use(state);
    const jelly = state.projectiles[0]!;
    const victim = one(state, 2);
    Object.assign(victim, { x: jelly.x, z: jelly.z });
    expect(of(run(state, 1), 'hit')[0]).toMatchObject({ id: 2, by: 1, with: 'jelly' });
    expect(victim.spin).toBeGreaterThan(0);
    // While spinning and for two seconds after, another one does nothing.
    run(state, 100);
    give(state, 1, 'jelly');
    use(state);
    Object.assign(victim, { x: state.projectiles[0]!.x, z: state.projectiles[0]!.z });
    expect(of(run(state, 1), 'hit')).toHaveLength(0);
  });

  function chase(): RaceState {
    const state = started(2);
    put(state, 2, 0.14);
    put(state, 1, 0.04);
    run(state, 1);
    give(state, 1, 'eraser');
    return state;
  }

  it('eraser warns once, then hits the kart ahead', () => {
    const state = chase();
    const events = [...use(state), ...run(state, 200)];
    expect(of(events, 'warned')).toEqual([{ kind: 'warned', id: 2 }]);
    expect(of(events, 'hit')[0]).toMatchObject({ id: 2, with: 'eraser' });
    expect(state.projectiles).toHaveLength(0);
  });

  it('eraser covers sixty metres of track a second', () => {
    const state = started(2);
    const track = trackOf(state.config.track);
    put(state, 2, 0.9);
    put(state, 1, 0.1);
    run(state, 1);
    give(state, 1, 'eraser');
    use(state);
    const at = () => locate(track, state.projectiles[0]!.x, state.projectiles[0]!.z, -1).at;
    const from = at();
    run(state, 60);
    expect((at() - from) * track.length).toBeCloseTo(60, -0.5);
  });

  it('eraser is stopped by a bubble, or by a jelly in the way', () => {
    const bubbled = chase();
    one(bubbled, 2).bubble = 500;
    const events = [...use(bubbled), ...run(bubbled, 200)];
    expect(of(events, 'blocked')).toEqual([{ kind: 'blocked', id: 2 }]);
    expect(of(events, 'hit')).toHaveLength(0);

    const jellied = chase();
    give(jellied, 2, 'jelly');
    use(jellied, 2);
    const after = [...use(jellied), ...run(jellied, 200)];
    expect(of(after, 'hit')).toHaveLength(0);
    expect(jellied.projectiles).toHaveLength(0);
  });

  it('popup covers everybody ahead and nobody behind', () => {
    const state = started(3);
    put(state, 1, 0.3);
    put(state, 2, 0.2);
    put(state, 3, 0.1);
    give(state, 2, 'popup');
    use(state, 2);
    expect(state.karts.map((k) => k.popup > 0)).toEqual([true, false, false]);
  });

  it('magnet drags towards the kart ahead, and waits if none is near', () => {
    const state = started(2);
    put(state, 2, 0.3);
    const k = put(state, 1, 0.02);
    give(state, 1, 'magnet');
    use(state);
    expect(k.item).toBe('magnet');
    put(state, 2, 0.07);
    use(state);
    expect(k.magnetTarget).toBe(2);
    run(state, 60);
    expect(k.speed).toBeGreaterThan(20);
  });
});

/** Six bots from the lights to the end. */
function race(track: TrackKey, seed: number, watch: (s: RaceState, e: RaceEvent[]) => void): RaceState {
  const state = create(6, {
    track,
    seed,
    entrants: Array.from({ length: 6 }, (_, i) => ({ id: -1 - i, key: FIGHTER_KEYS[(i + seed) % 4]!, cpu: true })),
  });
  const bots = state.karts.map((k) => createDriverBot(k.id, seed, 0.8));
  for (let i = 0; i < 60 * 240 && state.phase !== 'over'; i += 1) {
    watch(state, stepRace(state, new Map(bots.map((b) => [b.id, driveInput(b, state)]))));
  }
  return state;
}

// Whole matches, tick by tick: a second or two alone, several on a busy machine.
describe('whole races', { timeout: 30_000 }, () => {
  it('are deterministic', () => {
    const play = () => race('night', 3, () => {});
    expect(play()).toEqual(play());
  });

  it('says the last lap is the last when it starts, not when it is over', () => {
    const seen: string[] = [];
    race('desk', 2, (_, events) => {
      for (const e of events) {
        if (e.kind === 'lap' && e.id === -1) seen.push(e.final ? `${e.lap} last` : `${e.lap}`);
        if (e.kind === 'finish' && e.id === -1) seen.push('finish');
      }
    });
    expect(seen).toEqual(['1', '2 last', '3', 'finish']);
  });

  it.each(TRACK_KEYS)('six bots finish %s', (track) => {
    const laps: number[] = [];
    const bad: string[] = [];
    let falls = 0;
    for (let seed = 1; seed <= 10; seed += 1) {
      const still = new Map<number, number>();
      const places: number[] = [];
      const end = race(track, seed, (s, events) => {
        for (const e of events) {
          if (e.kind === 'fall') falls += 1;
          if (e.kind === 'lap' && e.lap > 1) laps.push(e.ticks / 60);
          if (e.kind === 'finish') places.push(e.place);
        }
        for (const k of s.karts) {
          for (const [name, value] of Object.entries(k)) {
            if (typeof value === 'number' && !Number.isFinite(value)) bad.push(`${seed}:${name}`);
          }
          const stopped = s.phase === 'race' && Math.abs(k.speed) < 3 && k.respawnIn === 0;
          const ticks = stopped ? (still.get(k.id) ?? 0) + 1 : 0;
          still.set(k.id, ticks);
          if (ticks === 360) bad.push(`${seed}: kart ${k.id} stuck at ${k.at.toFixed(3)}`);
        }
      });
      expect(end.phase).toBe('over');
      expect(places).toEqual([1, 2, 3, 4, 5, 6]);
      expect(end.karts.map((k) => k.place).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    }
    laps.sort((a, b) => a - b);
    const median = laps[laps.length >> 1]!;
    console.log(track, { lap: { min: laps[0], median, max: laps.at(-1) }, fallsPerRace: falls / 10 });
    expect(bad).toEqual([]);
    expect(median).toBeGreaterThanOrEqual(26);
    expect(median).toBeLessThanOrEqual(40);
    expect(falls / 10).toBeLessThan(2.5);
  });

  it.each(TRACK_KEYS)('drifting beats gripping on %s', (track) => {
    const time = (drifts: boolean) => {
      let total = 0;
      for (let seed = 1; seed <= 4; seed += 1) {
        const state = create(1, { mode: 'practice', track, seed });
        const bot = createDriverBot(1, seed, 0.9);
        bot.drifts = drifts;
        for (let i = 0; i < 60 * 200 && one(state).lap < 3; i += 1) {
          stepRace(state, new Map([[1, { ...driveInput(bot, state), item: false }]]));
        }
        total += state.raceTick;
      }
      return total / 4 / 3 / 60;
    };
    const drifting = time(true);
    const gripping = time(false);
    console.log(track, 'lap', { drifting, gripping });
    expect(drifting).toBeLessThan(gripping);
  });

  it('end 20 s after the first person is home; a finisher drives itself', () => {
    const state = started(2);
    const k = put(state, 1, 0.98, 20);
    Object.assign(k, { lap: 2, progress: 2.98 });
    const events = drive(state, 90);
    expect(of(events, 'finish')[0]).toMatchObject({ id: 1, place: 1 });
    const speed = k.speed;
    run(state, 120);
    expect(speed).toBeGreaterThan(10);
    expect(k.speed).toBeGreaterThan(10);
    expect(of(run(state, 1200), 'over')).toHaveLength(1);
    expect(one(state).place).toBe(1);
    expect(run(state, 5)).toEqual([]);
  });

  it('give the place to whoever is further over the line when two cross at once', () => {
    const state = started(2);
    for (const [id, over] of [[1, 0.0004], [2, 0.0012]] as const) {
      const k = put(state, id, 1 - 0.0002 + over / 10, 30, id === 1 ? -2 : 2);
      Object.assign(k, { lap: 2, progress: 3 - 0.0002 + over / 10 });
    }
    const events = drive(state, 5);
    const finishes = of(events, 'finish');
    expect(finishes.map((e) => [e.id, e.place])).toEqual([[2, 1], [1, 2]]);
    expect(finishes[0]!.ticks).toBe(finishes[1]!.ticks);
    expect([one(state, 1).place, one(state, 2).place]).toEqual([2, 1]);
  });

  it('do not hand out a lap for falling off after half a lap along the rail', () => {
    const state = started(1);
    const k = put(state, 1, 0.05, 20);
    run(state, 2);
    const safe = k.progress;
    // What riding a rail does: far along, with no safe spot since.
    const racer = k as Kart & { safeIndex: number; safeProgress: number };
    const { safeIndex, safeProgress } = racer;
    put(state, 1, 0.6, 0);
    Object.assign(racer, { safeIndex, safeProgress, progress: safe + 0.55, respawnIn: 1 });
    run(state, 1);
    expect(k.progress).toBeCloseTo(safe, 1);
  });

  it('end even if the only person never gets there', () => {
    // Hard left all the way round and round.
    const stuck: [number, KartInput] = [1, pad({ steer: -1 })];
    const state = create(6, {
      track: 'desk',
      entrants: Array.from({ length: 6 }, (_, i) => ({ id: i ? -i : 1, key: FIGHTER_KEYS[i % 4]!, cpu: i > 0 })),
    });
    const bots = state.karts.filter((k) => k.cpu).map((k) => createDriverBot(k.id, 1, 0.9));
    let home = 0;
    for (let i = 0; i < 60 * 300 && state.phase !== 'over'; i += 1) {
      const events = stepRace(state, new Map([stuck, ...bots.map((b): [number, KartInput] => [b.id, driveInput(b, state)])]));
      home += of(events, 'finish').length;
      if (home < 5) expect(state.closingIn).toBeNull();
    }
    expect(home).toBe(5);
    expect(state.phase).toBe('over');
    expect(one(state).place).toBe(6);
  });

  it('never end in practice, and keep the best lap', () => {
    const state = create(1, { mode: 'practice' });
    const bot = createDriverBot(1, 1, 1);
    while (one(state).lap < 4) stepRace(state, new Map([[1, driveInput(bot, state)]]));
    expect(state.phase).toBe('race');
    expect(one(state).bestLap).toBeGreaterThan(0);
  });
});
