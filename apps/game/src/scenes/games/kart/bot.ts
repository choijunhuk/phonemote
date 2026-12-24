import { DRIVERS } from './drivers.js';
import { locate, sampleAt, trackOf, wrapAngle, type Track } from './track.js';
import { NO_KART_INPUT, type Kart, type KartInput, type RaceState } from './types.js';

/**
 * A CPU driver. It presses what a phone would and obeys the same physics; a
 * lower `level` only looks less far, drifts fewer corners and wobbles more.
 */
export interface DriverBot {
  readonly id: number;
  readonly level: number;
  /** Off, it takes every corner on grip. */
  drifts: boolean;
  rng: number;
  index: number;
  /** Metres it likes to run off the racing line, so six do not queue. */
  lane: number;
  slow: number;
  backing: number;
  held: number;
  drifting: boolean;
}

export function createDriverBot(id: number, seed: number, level: number): DriverBot {
  const bot: DriverBot = {
    id,
    level: Math.min(1, Math.max(0, level)),
    drifts: true,
    rng: (seed ^ Math.imul(id, 0x9e3779b1)) >>> 0,
    index: -1,
    lane: 0,
    slow: 0,
    backing: 0,
    held: 0,
    drifting: false,
  };
  bot.lane = (random(bot) - 0.5) * 3;
  return bot;
}

/** mulberry32. */
function random(bot: DriverBot): number {
  bot.rng = (bot.rng + 0x6d2b79f5) >>> 0;
  let t = bot.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** How much the road turns between two distances ahead, positive to the right. */
function turnAhead(track: Track, index: number, from: number, to: number): number {
  let turn = 0;
  for (let m = from; m < to; m += 4) {
    turn -= wrapAngle(sampleAt(track, index + m + 4).heading - sampleAt(track, index + m).heading);
  }
  return turn;
}

export function driveInput(bot: DriverBot, state: RaceState): KartInput {
  const kart = state.karts.find((k) => k.id === bot.id);
  if (!kart || state.phase === 'over') return NO_KART_INPUT;
  // Right on the green light is the rocket start; a good driver usually gets it.
  if (state.phase === 'countdown') return NO_KART_INPUT;
  if (kart.respawnIn > 0) {
    bot.index = -1;
    return NO_KART_INPUT;
  }
  const track = trackOf(state.config.track);
  const here = locate(track, kart.x, kart.z, bot.index);
  bot.index = here.index;

  bot.slow = Math.abs(kart.speed) < 3 && kart.spin === 0 && state.raceTick > 90 ? bot.slow + 1 : 0;
  if (bot.slow > 60) {
    bot.backing = 45;
    bot.slow = 0;
  }
  if (bot.backing > 0) {
    bot.backing -= 1;
    const err = wrapAngle(kart.heading - here.heading);
    return { ...NO_KART_INPUT, brake: true, steer: clamp(-err * 2, -1, 1) };
  }

  const speed = Math.abs(kart.speed);
  const reach = Math.round((5 + speed * (0.3 + 0.15 * bot.level)) / track.step);
  const target = sampleAt(track, here.index + reach);
  // Cut towards the inside of what is coming.
  const bend = turnAhead(track, here.index, 0, 28);
  const room = target.width / 2 - 1.6;
  let lane = clamp(bend * 4 + bot.lane * (1 - Math.min(1, Math.abs(bend))), -room, room);
  lane = avoidJelly(state, kart, here.heading, lane, room);

  const tx = target.x - Math.cos(target.heading) * lane;
  const tz = target.z + Math.sin(target.heading) * lane;
  const course = speed > 2 ? Math.atan2(kart.vx, kart.vz) + (kart.speed < 0 ? Math.PI : 0) : kart.heading;
  // Positive means the target is to the right.
  const err = wrapAngle(course - Math.atan2(tx - kart.x, tz - kart.z));
  const wobble = (random(bot) - 0.5) * (1 - bot.level) * 0.3;
  let steer = clamp(err * 2.8 + wobble, -1, 1);

  const corner = turnAhead(track, here.index, 2, 30);
  let drift: boolean;
  if (kart.drift !== 0) {
    bot.held += 1;
    const left = turnAhead(track, here.index, 0, 22) * kart.drift;
    const wall = here.offset * kart.drift > here.width / 2 - 1.3;
    drift = left > 0.3 && !wall && bot.held < 200;
    // The path turns at turn * (0.85 + 0.5 * tight): ask for the tightness the line needs.
    const spec = DRIVERS[kart.key];
    const need = (err * kart.drift * 2.8) / spec.turn;
    steer = clamp((need - 0.85) / 0.5, -1, 1) * kart.drift;
    bot.drifting = drift;
  } else {
    bot.held = 0;
    const wanted = bot.drifts && Math.abs(corner) > 1.35 - bot.level * 0.4 && speed > 15 && Math.sign(steer) === Math.sign(corner);
    if (wanted && Math.abs(steer) > 0.32) bot.drifting = true;
    drift = bot.drifting && wanted;
    if (!wanted) bot.drifting = false;
  }

  const brake = kart.drift === 0 && !drift && speed > 17 && Math.abs(err) > 0.75;
  const straight = Math.abs(turnAhead(track, here.index, 0, 40)) < 0.5;
  const boost = kart.boosters > 0 && kart.boost === 0 && straight && random(bot) < 0.05 + bot.level * 0.1;
  return { steer, brake, drift, boost: boost || state.raceTick === 4 + Math.round((1 - bot.level) * 14), item: useNow(bot, state, kart, straight) };
}

function avoidJelly(state: RaceState, kart: Kart, heading: number, lane: number, room: number): number {
  for (const p of state.projectiles) {
    if (p.kind !== 'jelly' || Math.abs(p.y - kart.y) > 2) continue;
    const dx = p.x - kart.x;
    const dz = p.z - kart.z;
    const forward = dx * Math.sin(heading) + dz * Math.cos(heading);
    if (forward < 0 || forward > 18) continue;
    const side = -dx * Math.cos(heading) + dz * Math.sin(heading);
    const offset = locate(trackOf(state.config.track), kart.x, kart.z, -1).offset + side;
    if (Math.abs(offset - lane) < 2) return clamp(offset > 0 ? offset - 2.8 : offset + 2.8, -room, room);
  }
  return lane;
}

function useNow(bot: DriverBot, state: RaceState, kart: Kart, straight: boolean): boolean {
  if (!kart.item || random(bot) > 0.02 + bot.level * 0.05) return false;
  const gap = (o: Kart): number => o.progress - kart.progress;
  const others = state.karts.filter((o) => o !== kart);
  switch (kart.item) {
    case 'cola':
      return straight;
    case 'jelly':
      return others.length === 0 || others.some((o) => gap(o) < 0 && gap(o) > -0.08) || random(bot) < 0.1;
    case 'eraser':
      return others.some((o) => gap(o) > 0 && gap(o) < 0.2);
    case 'magnet':
      return others.some((o) => gap(o) > 0 && gap(o) * trackOf(state.config.track).length < 55);
    default:
      return true;
  }
}
