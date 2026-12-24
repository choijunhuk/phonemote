import { alive, moveBodies, random, separate, type Body, type GameRules, type Party } from './body.js';
import { bomb } from './games/bomb.js';
import { coins } from './games/coins.js';
import { paint } from './games/paint.js';
import { rope } from './games/rope.js';
import { sumo } from './games/sumo.js';
import { tiles } from './games/tiles.js';
import {
  GAME_KEYS,
  TICK_HZ,
  type PartyConfig,
  type PartyEvent,
  type PartyGameKey,
  type PartyInput,
  type PartyState,
} from './types.js';

/**
 * The set: intro, countdown, play, points, next game, podium. One call, one
 * tick; the only dice are `state.seed`.
 */

export const INTRO_TICKS = 4 * TICK_HZ;
/** A press in the first half second is the tail of the last game, not a skip. */
export const SKIP_AFTER = TICK_HZ / 2;
export const COUNT_TICKS = 3 * TICK_HZ;
export const SCORED_TICKS = 4 * TICK_HZ;
export const ROUNDS = 5;
const RING = 6;

export const GAMES: Readonly<Record<PartyGameKey, GameRules>> = { tiles, bomb, sumo, coins, rope, paint };

/** Points for a place among `n`: one for turning up, one per runner beaten, extra for the top two. */
export function pointsFor(place: number, n: number): number {
  return n - place + 1 + (place === 1 ? 3 : place === 2 ? 1 : 0);
}

function shuffled(state: { seed: number }): PartyGameKey[] {
  const list = [...GAME_KEYS];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random(state) * (i + 1));
    [list[i], list[j]] = [list[j] as PartyGameKey, list[i] as PartyGameKey];
  }
  return list;
}

export function createParty(config: PartyConfig): PartyState {
  const dice = { seed: config.seed >>> 0 };
  const rounds = Math.max(1, config.rounds ?? ROUNDS);
  let order: PartyGameKey[] = [config.only ?? 'tiles'];
  if (config.mode !== 'practice') {
    order = shuffled(dice);
    // More rounds than games: deal again, never the same game twice running.
    while (order.length < rounds) {
      const more = shuffled(dice);
      if (more[0] === order[order.length - 1]) more.reverse();
      order.push(...more);
    }
    order.length = rounds;
  }
  const runners = config.entrants.map(
    (e, seat): Body => ({
      id: e.id,
      seat,
      key: e.key,
      cpu: e.cpu,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      facing: 0,
      grounded: true,
      stun: 0,
      lunge: 0,
      cool: 0,
      out: false,
      outAt: null,
      count: 0,
      place: 0,
      won: 0,
      total: 0,
      bufJump: 0,
      coyote: 0,
      hitBy: null,
      guard: 0,
      credit: 0,
      wins: 0,
      back: 0,
    }),
  );
  const state: Party = {
    mode: config.mode,
    phase: 'intro',
    tick: 0,
    clock: 0,
    left: 0,
    round: 0,
    order,
    game: { key: 'bomb', bombs: [] },
    runners,
    seed: dice.seed,
    pending: [],
  };
  arrange(state);
  return state;
}

/** A new game's floor, and everybody on a ring facing the middle. */
function arrange(state: Party): void {
  const rules = GAMES[state.order[state.round] as PartyGameKey];
  state.tick = 0;
  state.clock = 0;
  state.left = rules.seconds * TICK_HZ;
  state.game = rules.setup(state);
  // Turned by chance, so that no seat always has the same neighbourhood.
  const turn = random(state) * Math.PI * 2;
  state.runners.forEach((body, i) => {
    const a = turn + (i / state.runners.length) * Math.PI * 2;
    place(body, Math.cos(a) * (rules.ring ?? RING), Math.sin(a) * (rules.ring ?? RING));
    Object.assign(body, { count: 0, place: 0, won: 0 });
  });
}

function place(body: Body, x: number, z: number): void {
  Object.assign(body, {
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    facing: Math.atan2(-z, -x),
    grounded: true,
    stun: 0,
    lunge: 0,
    cool: 0,
    out: false,
    outAt: null,
    bufJump: 0,
    coyote: 0,
    hitBy: null,
    guard: 0,
    credit: 0,
    back: 0,
  });
}

function enter(state: Party, phase: PartyState['phase']): void {
  state.phase = phase;
  state.tick = 0;
}

function announce(state: Party, events: PartyEvent[]): void {
  const last = state.mode !== 'practice' && state.round === state.order.length - 1;
  events.push({ kind: 'round', key: state.game.key, round: state.round, last });
}

export function skipIntro(state: PartyState): void {
  if (state.phase === 'intro' && state.tick >= SKIP_AFTER) state.tick = Math.max(state.tick, INTRO_TICKS);
}

/** The phone is gone: out of this round, and a bot's body from the next. */
export function leave(state: PartyState, id: number): void {
  const party = state as Party;
  const body = party.runners.find((r) => r.id === id);
  if (!body || body.cpu) return;
  body.cpu = true;
  if (party.phase === 'scored' || party.phase === 'over' || body.out) return;
  body.out = true;
  body.outAt = party.clock;
  body.lunge = 0;
  body.back = TICK_HZ;
  party.pending.push({ kind: 'out', id, by: null });
}

export function stepParty(state: PartyState, inputs: ReadonlyMap<number, PartyInput>): PartyEvent[] {
  const party = state as Party;
  const events = party.pending;
  party.pending = [];
  switch (party.phase) {
    case 'intro':
      if (party.tick === 0) announce(party, events);
      party.tick += 1;
      if (party.tick > INTRO_TICKS) enter(party, 'count');
      break;
    case 'count':
      if (party.tick % TICK_HZ === 0) events.push({ kind: 'count', n: 3 - party.tick / TICK_HZ });
      party.tick += 1;
      if (party.tick >= COUNT_TICKS) {
        enter(party, 'play');
        events.push({ kind: 'go' });
      }
      break;
    case 'play':
      play(party, inputs, events);
      break;
    case 'scored':
      party.tick += 1;
      if (party.tick >= SCORED_TICKS) advance(party, events);
      break;
    case 'over':
      party.tick += 1;
      break;
  }
  return events;
}

function play(state: Party, inputs: ReadonlyMap<number, PartyInput>, events: PartyEvent[]): void {
  const rules = GAMES[state.game.key];
  state.tick += 1;
  state.clock += 1;
  state.left -= 1;
  if (state.left === 10 * TICK_HZ) events.push({ kind: 'hurry' });
  moveBodies(state, rules, inputs, events);
  rules.step(state, events);
  if (state.mode === 'practice') comeBack(state, rules);
  if (rules.walls) separate(state, rules);
  if (decided(state, rules)) score(state, rules, events);
}

function comeBack(state: Party, rules: GameRules): void {
  for (const body of state.runners) {
    if (!body.out || --body.back > 0) continue;
    const seat = (body.seat / state.runners.length) * Math.PI * 2;
    const spot = rules.spot?.(state) ?? { x: Math.cos(seat) * RING, z: Math.sin(seat) * RING };
    place(body, spot.x, spot.z);
  }
}

function decided(state: Party, rules: GameRules): boolean {
  if (state.left <= 0) return true;
  if (state.mode === 'practice') {
    // Nobody is ever the last one; only a floor with nowhere left to stand ends it early.
    const game = state.game;
    return game.key === 'tiles' && game.tiles.filter((t) => t.mood !== 'gone').length < game.tiles.length / 6;
  }
  if (rules.counting) return alive(state).length === 0;
  return alive(state).length <= (state.runners.length > 1 ? 1 : 0);
}

/**
 * Places: whoever lasted longer is better, and all who are still in share first.
 * In the counting games the count decides, below everybody who stayed. Equal
 * results share the better place.
 */
function score(state: Party, rules: GameRules, events: PartyEvent[]): void {
  enter(state, 'scored');
  const n = state.runners.length;
  const worth = (r: Body): number => (r.out ? (r.outAt as number) - 1e9 : rules.counting ? r.count : 0);
  const double = state.round === state.order.length - 1 ? 2 : 1;
  for (const body of state.runners) {
    body.place = 1 + state.runners.filter((o) => worth(o) > worth(body)).length;
    if (state.mode === 'practice') continue;
    body.won = pointsFor(body.place, n) * double;
    body.total += body.won;
    if (body.place === 1) body.wins += 1;
  }
  events.push({ kind: 'scored' });
}

function advance(state: Party, events: PartyEvent[]): void {
  if (state.mode === 'practice') {
    arrange(state);
    announce(state, events);
    enter(state, 'count');
  } else if (state.round + 1 < state.order.length) {
    state.round += 1;
    arrange(state);
    enter(state, 'intro');
  } else {
    podium(state);
    enter(state, 'over');
    events.push({ kind: 'over' });
  }
}

/** Total, then rounds won, then the better last round; `place` becomes the final standing. */
function podium(state: Party): void {
  const beats = (a: Body, b: Body): boolean =>
    (a.total - b.total || a.wins - b.wins || a.won - b.won) > 0;
  for (const body of state.runners) {
    body.place = 1 + state.runners.filter((o) => beats(o, body)).length;
  }
}
