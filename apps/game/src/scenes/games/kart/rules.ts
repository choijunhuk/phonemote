import { driveInput, createDriverBot, type DriverBot } from './bot.js';
import { DRIVERS } from './drivers.js';
import { inStretch, locate, sampleAt, trackOf, wrapAngle, type Location, type Track } from './track.js';
import { TRACKS } from './tracks.js';
import {
  NO_KART_INPUT,
  TICK_S,
  type ItemKey,
  type Kart,
  type KartInput,
  type Projectile,
  type RaceConfig,
  type RaceEvent,
  type RaceState,
} from './types.js';

/**
 * The race: one call, one tick, no clock. The only dice are the item roulette's,
 * seeded from the config, so the same inputs give the same race.
 *
 * A kart has a `speed` along a `course`, which grip keeps near where the nose
 * points and a drift deliberately does not. What it remembers between ticks
 * lives on `Racer`, a `Kart` with more fields.
 */

export const COUNTDOWN_TICKS = 180;
const WHEELSPIN_WINDOW = 20;
const ROCKET_WINDOW = 12;
export const CLOSING_TICKS = 20 * 60;
/** With every CPU home and still no person, how long people may go on. */
export const LATE_TICKS = 90 * 60;

const BOOST_FACTOR = 1.35;
export const BOOSTER_TICKS = 96;
const PAD_TICKS = 60;
const COLA_TICKS = 72;
const START_BOOST_TICKS = 72;
const DRIFT_KICK = [0, 30, 48, 66] as const;
const DRIFT_LEVELS = [36, 78, 132] as const;
/** A corner held for about 1.2 s is 40% of a booster. */
const GAUGE_PER_TICK = 0.0055;
const MAX_BOOSTERS = 2;

const GRAVITY = 25;
const KART_RADIUS = 1.1;
const WALL_MARGIN = 0.7;
const BRAKE = 30;
const REVERSE = 7;
export const RESPAWN_TICKS = 80;
export const SAFE_TICKS = 90;
const AFTER_SPIN_SAFE = 120;
export const SPIN_TICKS = 75;

export const BOX_TICKS = 240;
export const ROLL_TICKS = 60;
export const BUBBLE_TICKS = 600;
export const POPUP_TICKS = 240;
export const MAGNET_TICKS = 150;
const MAGNET_RANGE = 60;
/** Along the track, and once it is close enough to steer for its target by itself: time to dodge. */
const ERASER_SPEED = 60;
const ERASER_HOMING_SPEED = 40;
const ERASER_LIFE = 480;
const ERASER_HOMING = 14;
const JELLY_LIFE = 1800;
const JELLY_ARMING = 30;

type Weights = Partial<Record<ItemKey, number>>;
const LEADER_ITEMS: Weights = { jelly: 5, bubble: 4 };
const MIDDLE_ITEMS: Weights = { cola: 3, eraser: 3, jelly: 2, bubble: 2, magnet: 1, popup: 0.5 };
const LAST_ITEMS: Weights = { cola: 3, magnet: 3, eraser: 2, popup: 2 };
/** Alone there is nobody to aim at. */
const ALONE_ITEMS: Weights = { cola: 3, jelly: 1, bubble: 1 };

interface Racer extends Kart {
  course: number;
  index: number;
  safeIndex: number;
  /** Progress when it was there: a rail can be ridden for half a lap without a safe spot. */
  safeProgress: number;
  driftTicks: number;
  prevDrift: boolean;
  wrongTicks: number;
  wheelspin: boolean;
  padCooldown: number;
  walled: boolean;
  /** Takes over the wheel after the flag. */
  auto: DriverBot | null;
}

interface Missile extends Projectile {
  index: number;
  /** Metres flown past that sample. */
  past: number;
  lateral: number;
  warned: boolean;
  age: number;
}

interface Race extends RaceState {
  rng: number;
  nextProjectile: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const approach = (v: number, target: number, step: number): number =>
  v < target ? Math.min(target, v + step) : Math.max(target, v - step);
const racers = (state: RaceState): Racer[] => state.karts as Racer[];
const missiles = (state: RaceState): Missile[] => state.projectiles as Missile[];

export function createRace(config: RaceConfig): RaceState {
  const def = TRACKS[config.track];
  const track = trackOf(config.track);
  const karts = config.entrants.map((entrant, seat): Racer => {
    // Two columns behind the line, staggered.
    const back = 4 + Math.floor(seat / 2) * 4 + (seat % 2) * 1.5;
    const index = Math.round((track.length - back) / track.step) % track.samples.length;
    const p = sampleAt(track, index);
    const side = seat % 2 === 0 ? -2.5 : 2.5;
    const at = p.at;
    return {
      id: entrant.id,
      seat,
      key: entrant.key,
      cpu: entrant.cpu,
      x: p.x - Math.cos(p.heading) * side,
      y: p.y,
      z: p.z + Math.sin(p.heading) * side,
      heading: p.heading,
      vx: 0,
      vy: 0,
      vz: 0,
      speed: 0,
      grounded: true,
      steer: 0,
      drift: 0,
      driftLevel: 0,
      gauge: 0,
      boosters: 0,
      boost: 0,
      item: null,
      rolling: 0,
      bubble: 0,
      spin: 0,
      popup: 0,
      magnet: 0,
      magnetTarget: null,
      safe: 0,
      respawnIn: 0,
      at,
      lap: -1,
      progress: at - 1,
      wrongWay: false,
      place: seat + 1,
      finishedAt: null,
      bestLap: null,
      lapStartedAt: 0,
      course: p.heading,
      index,
      safeIndex: index,
      safeProgress: at - 1,
      driftTicks: 0,
      prevDrift: false,
      wrongTicks: 0,
      wheelspin: false,
      padCooldown: 0,
      walled: false,
      auto: null,
    };
  });
  const boxes = def.itemRows.flatMap((at) => {
    const p = sampleAt(track, (at * track.length) / track.step);
    return [-0.3, -0.1, 0.1, 0.3].map((f) => ({
      x: p.x - Math.cos(p.heading) * f * p.width,
      y: p.y,
      z: p.z + Math.sin(p.heading) * f * p.width,
      gone: 0,
    }));
  });
  const state: Race = {
    config,
    track: def,
    phase: 'countdown',
    phaseTick: 0,
    raceTick: 0,
    karts,
    boxes,
    projectiles: [],
    closingIn: null,
    rng: config.seed >>> 0,
    nextProjectile: 1,
  };
  return state;
}

/** mulberry32. */
function random(state: Race): number {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function stepRace(state: RaceState, inputs: ReadonlyMap<number, KartInput>): RaceEvent[] {
  const events: RaceEvent[] = [];
  if (state.phase === 'over') return events;
  state.phaseTick += 1;
  const karts = racers(state);

  if (state.phase === 'countdown') {
    if (state.phaseTick % 60 === 1 && state.phaseTick < COUNTDOWN_TICKS) {
      events.push({ kind: 'count', value: (3 - Math.floor(state.phaseTick / 60)) as 3 | 2 | 1 });
    }
    for (const kart of karts) {
      const early = state.phaseTick > COUNTDOWN_TICKS - WHEELSPIN_WINDOW;
      if (early && inputs.get(kart.id)?.boost) kart.wheelspin = true;
    }
    if (state.phaseTick >= COUNTDOWN_TICKS) {
      state.phase = 'race';
      state.phaseTick = 0;
      events.push({ kind: 'go' });
    }
    return events;
  }

  state.raceTick += 1;
  const track = trackOf(state.config.track);
  for (const kart of karts) {
    const input = kart.auto
      ? driveInput(kart.auto, state)
      : (inputs.get(kart.id) ?? NO_KART_INPUT);
    stepKart(state as Race, track, kart, input, events);
  }
  bump(karts, events);
  stepBoxes(state as Race, events);
  stepProjectiles(state as Race, track, events);
  rank(state, events);
  callRace(state, events);
  return events;
}

function stepKart(state: Race, track: Track, k: Racer, input: KartInput, events: RaceEvent[]): void {
  if (k.respawnIn > 0) {
    k.respawnIn -= 1;
    if (k.respawnIn === 0) respawn(track, k, events);
    return;
  }
  const spec = DRIVERS[k.key];
  if (k.safe > 0) k.safe -= 1;
  if (k.bubble > 0) k.bubble -= 1;
  if (k.popup > 0) k.popup -= 1;
  if (k.padCooldown > 0) k.padCooldown -= 1;
  if (k.rolling > 0) {
    k.rolling -= 1;
    if (k.rolling === 0) {
      k.item = draw(state, k);
      events.push({ kind: 'itemReady', id: k.id, item: k.item });
    }
  }
  const spinning = k.spin > 0;
  if (spinning) {
    k.spin -= 1;
    if (k.spin === 0) k.safe = AFTER_SPIN_SAFE;
  }

  if (input.boost) {
    if (state.raceTick <= ROCKET_WINDOW && !k.wheelspin && k.boost === 0) {
      k.speed = spec.topSpeed * 0.6;
      events.push({ kind: 'rocketStart', id: k.id });
      startBoost(k, START_BOOST_TICKS, 'start', events);
    } else if (k.boosters > 0 && !spinning) {
      k.boosters -= 1;
      startBoost(k, BOOSTER_TICKS, 'booster', events);
    }
  }
  if (input.item && k.item && !spinning) useItem(state, track, k, events);

  k.steer = approach(k.steer, spinning ? 0 : clamp(input.steer, -1, 1), 7 * TICK_S);
  drive(k, input, events);
  if (k.magnet > 0) pull(state, k);

  // Grip brings the direction of travel to the nose; a drift holds it off.
  if (k.drift === 0 && k.grounded && !spinning) {
    k.course += wrapAngle(k.heading - k.course) * Math.min(1, 12 * TICK_S);
  }
  k.vx = Math.sin(k.course) * k.speed;
  k.vz = Math.cos(k.course) * k.speed;
  const wasY = k.y;
  k.x += k.vx * TICK_S;
  k.z += k.vz * TICK_S;

  const before = k.index;
  let here = locate(track, k.x, k.z, k.index);
  here = walls(state, track, k, here, events);
  vertical(state, track, k, here, before, wasY, events);
  if (k.respawnIn > 0) return;
  k.index = here.index;
  lapping(state, track, k, here, events);
  pads(track, k, here, events);
}

function startBoost(k: Racer, ticks: number, from: 'booster' | 'drift' | 'pad' | 'cola' | 'start', events: RaceEvent[]): void {
  k.boost = Math.max(k.boost, ticks);
  events.push({ kind: 'boost', id: k.id, from });
}

/** Throttle, brake, steering and drift: everything that sets speed and nose. */
function drive(k: Racer, input: KartInput, events: RaceEvent[]): void {
  const spec = DRIVERS[k.key];
  const spinning = k.spin > 0;
  const boosting = k.boost > 0;
  if (boosting) k.boost -= 1;

  if (spinning) {
    endDrift(k, events, false);
    k.speed = approach(k.speed, spec.topSpeed * 0.15, 30 * TICK_S);
    return;
  }

  if (k.grounded) {
    if (input.brake) {
      k.speed = approach(k.speed, -REVERSE, (k.speed > 0 ? BRAKE : spec.accel * 0.6) * TICK_S);
    } else {
      const top = spec.topSpeed * (boosting ? BOOST_FACTOR : k.drift !== 0 ? 0.97 : 1);
      if (k.speed > top) k.speed = approach(k.speed, top, 9 * TICK_S);
      else {
        const spun = k.wheelspin && k.speed < 12 ? 0.55 : 1;
        const push = boosting ? spec.accel * 2.5 + 10 : spec.accel * clamp(1.5 - k.speed / top, 0.35, 1.2) * spun;
        k.speed = approach(k.speed, top, push * TICK_S);
      }
    }
    if (k.speed >= 12) k.wheelspin = false;
  }

  const want = input.drift && !input.brake;
  if (k.drift === 0 && want && k.grounded && k.speed > 12 && Math.abs(k.steer) > 0.3) {
    k.drift = k.steer > 0 ? 1 : -1;
    k.driftTicks = 0;
    events.push({ kind: 'driftStart', id: k.id });
  } else if (k.drift !== 0 && (!want || k.speed < 9)) {
    endDrift(k, events, !input.brake && k.speed >= 9);
  }
  k.prevDrift = input.drift;

  // Steering right makes the heading smaller.
  if (k.drift !== 0) {
    const tight = k.steer * k.drift;
    const rate = spec.turn * (0.85 + 0.5 * tight) * k.drift;
    if (k.grounded) k.course -= rate * TICK_S;
    const slip = 0.42 + 0.18 * tight;
    const nose = k.course - k.drift * slip;
    k.heading += wrapAngle(nose - k.heading) * Math.min(1, 10 * TICK_S);
    if (k.grounded) {
      k.driftTicks += 1;
      const level = DRIFT_LEVELS.filter((t) => k.driftTicks >= t).length as 0 | 1 | 2 | 3;
      if (level > k.driftLevel) {
        k.driftLevel = level;
        events.push({ kind: 'driftLevel', id: k.id, level: level as 1 | 2 | 3 });
      }
      if (tight > -0.7) k.gauge = Math.min(1, k.gauge + GAUGE_PER_TICK * spec.drift);
    }
  } else {
    const grip = clamp(Math.abs(k.speed) / 8, 0, 1) * (1 - 0.2 * clamp((Math.abs(k.speed) - 14) / 12, 0, 1));
    const rate = k.grounded ? spec.turn * grip * (k.speed < 0 ? -1 : 1) : 0.7;
    k.heading -= k.steer * rate * TICK_S;
  }
  k.heading = wrapAngle(k.heading);
  k.course = wrapAngle(k.course);

  if (k.gauge >= 1 && k.boosters < MAX_BOOSTERS) {
    k.gauge = 0;
    k.boosters += 1;
    events.push({ kind: 'gaugeFull', id: k.id, boosters: k.boosters });
  }
}

function endDrift(k: Racer, events: RaceEvent[], kick: boolean): void {
  if (k.drift === 0) return;
  const level = k.driftLevel;
  k.drift = 0;
  k.driftLevel = 0;
  k.driftTicks = 0;
  events.push({ kind: 'driftEnd', id: k.id, level });
  if (kick && level > 0) startBoost(k, DRIFT_KICK[level], 'drift', events);
}

function isOpen(track: Track, at: number, offset: number): boolean {
  return track.def.open.some((o) => o.side === Math.sign(offset) && inStretch(at, o.from, o.to));
}

/** Guard rails: slide along, lose speed by the angle, never stick. */
function walls(state: Race, track: Track, k: Racer, here: Location, events: RaceEvent[]): Location {
  const limit = here.width / 2 - WALL_MARGIN;
  const over = Math.abs(here.offset) - limit;
  // Well below the road is past the rail, not against it.
  if (over <= 0 || isOpen(track, here.at, here.offset) || k.y < here.y - 1.5) {
    k.walled = false;
    return here;
  }
  const side = Math.sign(here.offset);
  k.x += Math.cos(here.heading) * side * over;
  k.z -= Math.sin(here.heading) * side * over;

  const travel = k.speed < 0 ? k.course + Math.PI : k.course;
  const angle = wrapAngle(travel - here.heading);
  // Positive `angle` is leftwards, so it runs into the left (negative) side.
  if (-Math.sin(angle) * side > 0) {
    const head = Math.abs(Math.sin(angle));
    const hit = Math.abs(k.speed) * head;
    k.speed *= 1 - 0.5 * head * head - 0.002;
    const along = Math.cos(angle) >= 0 ? here.heading : here.heading + Math.PI;
    k.course = wrapAngle(k.speed < 0 ? along + Math.PI : along);
    // The nose follows the rail a little, more after hitting it square.
    const turn = head > 0.75 ? 0.3 : 0.04;
    k.heading = wrapAngle(k.heading + wrapAngle(here.heading - k.heading) * turn);
    if (head > 0.75) endDrift(k, events, false);
    // Turned right round by the rail: stop, so the throttle pulls the way the nose points.
    if (k.speed > 0 && Math.cos(k.heading - k.course) < 0) {
      k.speed = 0;
      k.course = k.heading;
    }
    if (!k.walled && hit > 3) events.push({ kind: 'wall', id: k.id, x: k.x, y: k.y, z: k.z, speed: hit });
    k.walled = true;
  }
  return locate(track, k.x, k.z, here.index);
}

/** Ramps, gaps, open edges: following the road, or flying and maybe falling. */
function vertical(
  state: Race,
  track: Track,
  k: Racer,
  here: Location,
  before: number,
  wasY: number,
  events: RaceEvent[],
): void {
  const onRoad = !here.gap && !(Math.abs(here.offset) > here.width / 2 + 0.3 && isOpen(track, here.at, here.offset));
  if (k.grounded) {
    const n = track.samples.length;
    const moved = (here.index - before + n) % n;
    const ramp = track.def.ramps.find((r) => {
      const to = (Math.floor((r.at * track.length) / track.step) - before + n) % n;
      return to > 0 && to <= moved && moved < n / 2;
    });
    if (ramp && k.speed > 4) {
      k.grounded = false;
      k.vy = ramp.power + Math.sin(sampleAt(track, here.index).pitch) * k.speed;
      k.y += k.vy * TICK_S;
      events.push({ kind: 'jump', id: k.id });
    } else if (!onRoad) {
      k.grounded = false;
      k.vy = 0;
    } else {
      k.y = here.y;
      k.vy = (k.y - wasY) / TICK_S;
      const clearOfGap = !track.def.gaps.some((g) => {
        const ahead = ((g.from - here.at + 1) % 1) * track.length;
        return ahead < 35;
      });
      if (clearOfGap && Math.abs(here.offset) < here.width / 2 - 1.2 && k.spin === 0) {
        k.safeIndex = here.index;
        k.safeProgress = k.progress + lapStep(k.at, here.at);
      }
      return;
    }
    return;
  }
  k.vy -= GRAVITY * TICK_S;
  k.y += k.vy * TICK_S;
  k.course += wrapAngle(k.heading - k.course) * TICK_S;
  if (onRoad && k.vy <= 0 && k.y <= here.y && wasY >= here.y - 0.6) {
    events.push({ kind: 'land', id: k.id, speed: -k.vy });
    k.y = here.y;
    k.vy = 0;
    k.grounded = true;
  } else if (k.y < here.y - 4) {
    events.push({ kind: 'fall', id: k.id });
    k.respawnIn = RESPAWN_TICKS;
    k.speed = 0;
    k.vx = 0;
    k.vz = 0;
    k.boost = 0;
    k.magnet = 0;
    k.magnetTarget = null;
    endDrift(k, events, false);
  }
}

/** From one place on the lap to another the short way round, in laps. */
function lapStep(from: number, to: number): number {
  const delta = to - from;
  return delta > 0.5 ? delta - 1 : delta < -0.5 ? delta + 1 : delta;
}

function respawn(track: Track, k: Racer, events: RaceEvent[]): void {
  const p = sampleAt(track, k.safeIndex);
  const n = track.samples.length;
  // Back to where the road was last sound; the progress goes back with it.
  k.progress = k.safeProgress;
  k.at = p.at;
  k.index = k.safeIndex % n;
  k.x = p.x;
  k.y = p.y;
  k.z = p.z;
  k.heading = p.heading;
  k.course = p.heading;
  k.speed = 0;
  k.vy = 0;
  k.steer = 0;
  k.spin = 0;
  k.grounded = true;
  k.safe = SAFE_TICKS;
  events.push({ kind: 'respawn', id: k.id });
}

/** Progress is the signed sum of movement along the line, so the line cannot be farmed. */
function lapping(state: Race, track: Track, k: Racer, here: Location, events: RaceEvent[]): void {
  k.progress += lapStep(k.at, here.at);
  k.at = here.at;

  const forward = k.speed * Math.cos(wrapAngle(k.course - here.heading));
  k.wrongTicks = forward < -3 ? k.wrongTicks + 1 : forward > 1 ? 0 : k.wrongTicks;
  k.wrongWay = k.wrongTicks > 45;

  if (k.finishedAt !== null || Math.floor(k.progress) <= k.lap) return;
  k.lap = Math.floor(k.progress);
  const ticks = state.raceTick - k.lapStartedAt;
  k.lapStartedAt = state.raceTick;
  if (k.lap === 0) return;
  k.bestLap = k.bestLap === null ? ticks : Math.min(k.bestLap, ticks);
  const endless = state.config.mode === 'practice';
  events.push({ kind: 'lap', id: k.id, lap: k.lap, ticks, final: !endless && k.lap === state.track.laps - 1 });
  if (!endless && k.lap >= state.track.laps) {
    // `rank` says in which place, once everybody has moved.
    k.finishedAt = state.raceTick;
    k.auto = createDriverBot(k.id, state.config.seed, 0.6);
  }
}

function pads(track: Track, k: Racer, here: Location, events: RaceEvent[]): void {
  if (!k.grounded) return;
  for (const pad of track.def.pads) {
    const along = (((here.at - pad.at + 1.5) % 1) - 0.5) * track.length;
    if (Math.abs(along) > 2.5 || Math.abs(here.offset - pad.side * (here.width / 2 - 1.2)) > 1.6) continue;
    if (k.padCooldown === 0) startBoost(k, PAD_TICKS, 'pad', events);
    k.padCooldown = 30;
  }
}

/** Karts are circles; the lighter one gives way. */
function bump(karts: Racer[], events: RaceEvent[]): void {
  for (let i = 0; i < karts.length; i += 1) {
    for (let j = i + 1; j < karts.length; j += 1) {
      const a = karts[i] as Racer;
      const b = karts[j] as Racer;
      if (a.respawnIn > 0 || b.respawnIn > 0 || Math.abs(a.y - b.y) > 1.2) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const distance = Math.hypot(dx, dz);
      if (distance >= KART_RADIUS * 2 || distance === 0) continue;
      const nx = dx / distance;
      const nz = dz / distance;
      const wa = DRIVERS[a.key].weight;
      const wb = DRIVERS[b.key].weight;
      const overlap = KART_RADIUS * 2 - distance;
      a.x -= nx * overlap * (wb / (wa + wb));
      a.z -= nz * overlap * (wb / (wa + wb));
      b.x += nx * overlap * (wa / (wa + wb));
      b.z += nz * overlap * (wa / (wa + wb));
      const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
      if (closing <= 0) continue;
      shove(a, -nx * closing * 1.3 * (wb / (wa + wb)), -nz * closing * 1.3 * (wb / (wa + wb)));
      shove(b, nx * closing * 1.3 * (wa / (wa + wb)), nz * closing * 1.3 * (wa / (wa + wb)));
      if (closing > 3) {
        events.push({ kind: 'bump', a: a.id, b: b.id, x: a.x + dx / 2, y: a.y, z: a.z + dz / 2, speed: closing });
      }
    }
  }
}

function shove(k: Racer, dvx: number, dvz: number): void {
  const vx = k.vx + dvx;
  const vz = k.vz + dvz;
  const sign = k.speed < 0 ? -1 : 1;
  k.vx = vx;
  k.vz = vz;
  k.speed = Math.hypot(vx, vz) * sign;
  if (k.speed !== 0) k.course = Math.atan2(vx * sign, vz * sign);
}

/** 0 for the leader, 1 for last. */
function draw(state: Race, k: Racer): ItemKey {
  const last = state.karts.length;
  const pool: Weights =
    last === 1 ? ALONE_ITEMS : k.place === 1 ? LEADER_ITEMS : k.place === last ? LAST_ITEMS : MIDDLE_ITEMS;
  const entries = Object.entries(pool) as [ItemKey, number][];
  let roll = random(state) * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [item, weight] of entries) {
    roll -= weight;
    if (roll < 0) return item;
  }
  return (entries[0] as [ItemKey, number])[0];
}

const untouchable = (k: Kart): boolean => k.spin > 0 || k.safe > 0 || k.respawnIn > 0 || k.finishedAt !== null;

/** The closest kart ahead on the road, by place. */
function ahead(state: Race, k: Racer): Racer | null {
  const before = racers(state).filter((o) => o !== k && o.finishedAt === null && o.progress > k.progress);
  before.sort((a, b) => a.progress - b.progress);
  return before[0] ?? null;
}

function useItem(state: Race, track: Track, k: Racer, events: RaceEvent[]): void {
  const item = k.item as ItemKey;
  if (item === 'magnet') {
    const target = ahead(state, k);
    // Nothing in reach: keep it.
    if (!target || (target.progress - k.progress) * track.length > MAGNET_RANGE) return;
    k.magnet = MAGNET_TICKS;
    k.magnetTarget = target.id;
  }
  k.item = null;
  events.push({ kind: 'itemUsed', id: k.id, item });
  if (item === 'cola') startBoost(k, COLA_TICKS, 'cola', events);
  else if (item === 'bubble') k.bubble = BUBBLE_TICKS;
  else if (item === 'popup') {
    for (const other of racers(state)) {
      if (other !== k && other.progress > k.progress && !untouchable(other)) other.popup = POPUP_TICKS;
    }
  } else if (item === 'jelly' || item === 'eraser') {
    const back = item === 'jelly' ? -2.5 : 2;
    const x = k.x + Math.sin(k.heading) * back;
    const z = k.z + Math.cos(k.heading) * back;
    const here = locate(track, x, z, k.index);
    const missile: Missile = {
      id: state.nextProjectile,
      by: k.id,
      kind: item,
      x,
      y: item === 'jelly' ? here.y : k.y,
      z,
      heading: k.heading,
      target: item === 'eraser' ? (ahead(state, k)?.id ?? null) : null,
      life: item === 'jelly' ? JELLY_LIFE : ERASER_LIFE,
      index: here.index,
      past: 0,
      lateral: here.offset,
      warned: false,
      age: 0,
    };
    state.nextProjectile += 1;
    missiles(state).push(missile);
  }
}

function pull(state: Race, k: Racer): void {
  k.magnet -= 1;
  const target = state.karts.find((o) => o.id === k.magnetTarget);
  const distance = target ? Math.hypot(target.x - k.x, target.z - k.z) : 0;
  if (!target || target.respawnIn > 0 || distance < 3 || k.spin > 0) k.magnet = 0;
  if (k.magnet === 0 || !target) {
    k.magnetTarget = null;
    return;
  }
  const want = Math.atan2(target.x - k.x, target.z - k.z);
  k.course += wrapAngle(want - k.course) * Math.min(1, 3 * TICK_S);
  k.speed = approach(k.speed, DRIVERS[k.key].topSpeed * 1.3, 30 * TICK_S);
}

function stepBoxes(state: Race, events: RaceEvent[]): void {
  for (const box of state.boxes) {
    if (box.gone > 0) {
      box.gone -= 1;
      continue;
    }
    const k = racers(state).find(
      (o) => o.respawnIn === 0 && Math.hypot(o.x - box.x, o.z - box.z) < 1.6 && Math.abs(o.y - box.y) < 2,
    );
    if (!k) continue;
    box.gone = BOX_TICKS;
    events.push({ kind: 'box', id: k.id, x: box.x, y: box.y, z: box.z });
    if (!k.item && k.rolling === 0 && k.finishedAt === null) k.rolling = ROLL_TICKS;
  }
}

function strike(k: Racer, by: number, kind: 'eraser' | 'jelly', events: RaceEvent[]): void {
  if (k.bubble > 0) {
    k.bubble = 0;
    events.push({ kind: 'blocked', id: k.id });
    return;
  }
  endDrift(k, events, false);
  k.spin = SPIN_TICKS;
  k.boost = 0;
  k.magnet = 0;
  k.magnetTarget = null;
  events.push({ kind: 'hit', id: k.id, by, with: kind });
}

function stepProjectiles(state: Race, track: Track, events: RaceEvent[]): void {
  const list = missiles(state);
  const spent = new Set<Missile>();
  for (const p of list) {
    p.age += 1;
    p.life -= 1;
    if (p.life <= 0) spent.add(p);
    if (spent.has(p)) continue;
    if (p.kind === 'eraser') fly(state, track, p, spent, events);
    for (const k of racers(state)) {
      if (spent.has(p)) break;
      // Jelly catches anybody, its owner once it has settled; an eraser only its target.
      const meant = p.kind === 'jelly' ? k.id !== p.by || p.age > JELLY_ARMING : k.id === p.target;
      if (!meant || Math.hypot(k.x - p.x, k.z - p.z) > 1.4 || Math.abs(k.y - p.y) > 2) continue;
      if (untouchable(k)) {
        if (p.kind === 'eraser') spent.add(p);
        continue;
      }
      strike(k, p.by, p.kind, events);
      spent.add(p);
    }
  }
  // A jelly in the way eats an eraser.
  for (const p of list) {
    if (p.kind !== 'eraser' || spent.has(p)) continue;
    const jelly = list.find(
      (j) => j.kind === 'jelly' && !spent.has(j) && Math.hypot(j.x - p.x, j.z - p.z) < 1.5 && Math.abs(j.y - p.y) < 2,
    );
    if (jelly) spent.add(p).add(jelly);
  }
  for (let i = list.length - 1; i >= 0; i -= 1) if (spent.has(list[i] as Missile)) list.splice(i, 1);
}

function fly(state: Race, track: Track, p: Missile, spent: Set<Missile>, events: RaceEvent[]): void {
  const target = racers(state).find((k) => k.id === p.target);
  const near = target && Math.hypot(target.x - p.x, target.z - p.z) < ERASER_HOMING && Math.abs(target.y - p.y) < 3;
  if (near) {
    const step = ERASER_HOMING_SPEED * TICK_S;
    p.heading = Math.atan2(target.x - p.x, target.z - p.z);
    p.x += Math.sin(p.heading) * step;
    p.z += Math.cos(p.heading) * step;
    p.y = approach(p.y, target.y, 8 * TICK_S);
    const here = locate(track, p.x, p.z, p.index);
    p.index = here.index;
    p.lateral = here.offset;
    // Leaving the line to home is where a rail can catch it.
    if (Math.abs(here.offset) > here.width / 2) spent.add(p);
  } else {
    p.past += ERASER_SPEED * TICK_S;
    const samples = Math.floor(p.past / track.step);
    p.past -= samples * track.step;
    p.index = (p.index + samples) % track.samples.length;
    const s = sampleAt(track, p.index);
    p.lateral = approach(p.lateral, 0, 6 * TICK_S);
    p.x = s.x - Math.cos(s.heading) * p.lateral;
    p.z = s.z + Math.sin(s.heading) * p.lateral;
    p.y = s.y;
    p.heading = s.heading;
  }
  if (target && !p.warned && Math.hypot(target.x - p.x, target.z - p.z) < 25) {
    p.warned = true;
    events.push({ kind: 'warned', id: target.id });
  }
}

/** Finishers in order of finishing, everybody else, and any who cross together, by how far they have got. */
function rank(state: RaceState, events: RaceEvent[]): void {
  const order = [...racers(state)].sort(
    (a, b) =>
      (a.finishedAt ?? Infinity) - (b.finishedAt ?? Infinity) ||
      (a.finishedAt !== null && a.finishedAt < state.raceTick ? a.place - b.place : b.progress - a.progress) ||
      a.seat - b.seat,
  );
  order.forEach((k, i) => {
    if (k.place !== i + 1) events.push({ kind: 'place', id: k.id, from: k.place, to: i + 1 });
    k.place = i + 1;
    if (k.finishedAt === state.raceTick) events.push({ kind: 'finish', id: k.id, place: k.place, ticks: state.raceTick });
  });
}

function callRace(state: RaceState, events: RaceEvent[]): void {
  if (state.config.mode === 'practice') return;
  const people = state.karts.filter((k) => !k.cpu);
  const home = (k: Kart): boolean => k.finishedAt !== null;
  const first = people.length ? people.some(home) : state.karts.some(home);
  if (state.closingIn !== null) state.closingIn -= 1;
  if (first) state.closingIn = Math.min(state.closingIn ?? CLOSING_TICKS, CLOSING_TICKS);
  else if (state.closingIn === null && state.karts.some((k) => k.cpu) && state.karts.every((k) => !k.cpu || home(k))) {
    // Nobody at the wheel, or nobody getting there: the race still has to end.
    state.closingIn = LATE_TICKS;
  }
  if (state.closingIn === 0 || state.karts.every(home)) {
    state.phase = 'over';
    state.phaseTick = 0;
    events.push({ kind: 'over' });
  }
}
