import { RADIUS, STUN, alive, knockOut, random, type Body, type GameRules, type Party } from '../body.js';
import { TICK_HZ, TRAY, type Bar, type PartyEvent, type RopeState } from '../types.js';

export const LOW = 0.5;
export const HIGH = 2.2;
/** Toys are this tall: under a high bar only with the feet near the ground. */
const TALL = 1.7;
/** Half the bar's thickness plus a little of the body. */
const HALF = 0.3;
/** The post in the middle, where a bar would never let go of anybody. */
export const HUB = 1.3;
export const SECOND_AT = 18 * TICK_HZ;
/** When the high bar is about: [from, to) in seconds. */
const HIGH_TIMES: ReadonlyArray<readonly [number, number]> = [
  [12, 16],
  [24, 30],
  [36, 45],
];
const GHOST = 90;
/** Ticks a runner who spent the spare is left alone. */
const MERCY = 90;

/** Seconds a turn of the first bar takes, by the clock. */
export function period(clock: number): number {
  const s = clock / TICK_HZ;
  return s < 30 ? 5 - s * 0.085 : Math.max(1.2, 2.45 - (s - 30) * 0.09);
}

interface Gym extends RopeState {
  bars: Bar[];
  spare: number[];
  /** Ticks each runner is still left alone. */
  readonly mercy: Map<number, number>;
  /** Which way the first bar turns. */
  way: 1 | -1;
}

const first = (gym: Gym): Bar => gym.bars[0] as Bar;
const bar = (angle: number, height: number): Bar => ({ angle, speed: 0, length: TRAY, height, ghost: GHOST });
/** Into -π/2..π/2: a bar reaches both ways, so half a turn is the same place. */
export const halfTurn = (a: number): number => a - Math.PI * Math.round(a / Math.PI);

export const rope: GameRules = {
  seconds: 45,
  counting: false,
  knock: 9,
  walls: true,
  setup(state: Party): RopeState {
    const gym: Gym = {
      key: 'rope',
      bars: [bar(random(state) * Math.PI * 2, LOW)],
      way: random(state) < 0.5 ? 1 : -1,
      spare: state.runners.map((r) => r.id),
      mercy: new Map(),
    };
    return gym;
  },
  step(state: Party, events: PartyEvent[]): void {
    const gym = state.game as Gym;
    const speed = (gym.way * 2 * Math.PI) / (period(state.clock) * TICK_HZ);
    const second = state.clock / TICK_HZ;
    let two = gym.bars.find((b, i) => i > 0 && b.height === LOW);
    if (!two && state.clock >= SECOND_AT) {
      two = bar(first(gym).angle + Math.PI / 2, LOW);
      gym.bars.push(two);
    }
    let high = gym.bars.find((b) => b.height === HIGH);
    const wanted = HIGH_TIMES.some(([from, to]) => second >= from && second < to);
    if (wanted && !high) {
      high = bar(first(gym).angle + Math.PI / 2, HIGH);
      gym.bars.push(high);
    } else if (!wanted && high) {
      gym.bars.splice(gym.bars.indexOf(high), 1);
      high = undefined;
    }

    for (const [id, ticks] of gym.mercy) gym.mercy.set(id, ticks - 1);

    for (const body of alive(state)) {
      const d = Math.hypot(body.x, body.z);
      if (d < HUB) {
        const a = d > 0 ? Math.atan2(body.z, body.x) : body.id;
        body.x = Math.cos(a) * HUB;
        body.z = Math.sin(a) * HUB;
      }
    }

    for (const b of gym.bars) {
      // The high bar keeps a quarter turn behind the first, so no jump is asked of both at once.
      b.speed = b === two ? -speed * 0.6 : speed;
      if (b === high) b.angle = first(gym).angle + Math.PI / 2;
      else b.angle += b.speed;
      if ((b.ghost ?? 0) > 0) {
        b.ghost = (b.ghost as number) - 1;
        continue;
      }
      for (const body of alive(state)) {
        if ((gym.mercy.get(body.id) ?? 0) <= 0 && struck(b, body)) whack(state, b, body, events);
      }
    }
  },
  spot(state) {
    const a = random(state) * Math.PI * 2;
    return { x: Math.cos(a) * (TRAY - 2), z: Math.sin(a) * (TRAY - 2) };
  },
};

function struck(b: Bar, body: Body): boolean {
  const inTheWay = b.height === LOW ? body.y < LOW : body.y + TALL > HIGH;
  if (!inTheWay) return false;
  const r = Math.hypot(body.x, body.z);
  if (r > b.length + RADIUS) return false;
  const now = halfTurn(Math.atan2(body.z, body.x) - b.angle);
  const before = halfTurn(now + b.speed);
  // Touching it, or it swept past between one tick and the next.
  return Math.abs(now) * r < HALF || (now * before < 0 && Math.abs(now - before) < 1);
}

function whack(state: Party, b: Bar, body: Body, events: PartyEvent[]): void {
  const a = Math.atan2(body.z, body.x);
  const way = Math.sign(b.speed) || 1;
  body.vx = -Math.sin(a) * way * 10;
  body.vz = Math.cos(a) * way * 10;
  body.vy = 6;
  body.grounded = false;
  events.push({ kind: 'whack', id: body.id });
  const gym = state.game as Gym;
  const spare = gym.spare.indexOf(body.id);
  if (spare < 0) {
    knockOut(state, body, events);
    return;
  }
  gym.spare.splice(spare, 1);
  gym.mercy.set(body.id, MERCY);
  body.stun = STUN * 2;
}
