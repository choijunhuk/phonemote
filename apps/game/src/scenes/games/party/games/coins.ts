import { TICK_S, GRAVITY, alive, confine, random, type Body, type GameRules, type Party } from '../body.js';
import { TICK_HZ, TRAY, type Coin, type CoinsState, type PartyEvent } from '../types.js';

export const SPILL = 3;
const RAIN_EVERY = 14;
const GOLD_EVERY = 4 * TICK_HZ;
const LIFE = 8 * TICK_HZ;
const DROP_FROM = 6;
const REACH = 0.8;

export interface Falling extends Coin {
  vx: number;
  vz: number;
  /** Ticks before it can be picked up, so that spilled coins do not jump straight back. */
  wait: number;
}

interface Purse extends CoinsState {
  coins: Falling[];
  nextId: number;
}

function drop(state: Party, part: Partial<Falling> & { x: number; z: number }): void {
  const purse = state.game as Purse;
  purse.nextId += 1;
  purse.coins.push({ id: purse.nextId, y: DROP_FROM, vy: 0, worth: 1, left: LIFE, vx: 0, vz: 0, wait: 0, ...part });
}

function rain(state: Party, worth: number, spread: number): void {
  const a = random(state) * Math.PI * 2;
  // The square root spreads them evenly over the disc.
  const d = Math.sqrt(random(state)) * spread;
  drop(state, { x: Math.cos(a) * d, z: Math.sin(a) * d, worth });
}

export const coins: GameRules = {
  seconds: 35,
  counting: true,
  knock: 9,
  walls: true,
  setup: (): CoinsState => ({ key: 'coins', coins: [], nextId: 0 }) as Purse,
  hit(state: Party, _by: Body, victim: Body, events: PartyEvent[]): void {
    const count = Math.min(SPILL, victim.count);
    if (count === 0) return;
    victim.count -= count;
    events.push({ kind: 'spill', id: victim.id, count });
    for (let i = 0; i < count; i += 1) {
      const a = random(state) * Math.PI * 2;
      drop(state, { x: victim.x, y: 1, z: victim.z, vy: 6, vx: Math.cos(a) * 4, vz: Math.sin(a) * 4, wait: 30 });
    }
  },
  step(state: Party, events: PartyEvent[]): void {
    const purse = state.game as Purse;
    if (state.clock % RAIN_EVERY === 0) rain(state, 1, TRAY - 1);
    if (state.clock % GOLD_EVERY === GOLD_EVERY / 2) rain(state, 5, TRAY * 0.3);
    for (const coin of purse.coins) {
      coin.left -= 1;
      if (coin.wait > 0) coin.wait -= 1;
      if (coin.y > 0 || coin.vy > 0) {
        coin.vy -= GRAVITY * 0.5 * TICK_S;
        coin.y = Math.max(0, coin.y + coin.vy * TICK_S);
        coin.x += coin.vx * TICK_S;
        coin.z += coin.vz * TICK_S;
        confine(coin);
        if (coin.y === 0) coin.vy = coin.vx = coin.vz = 0;
      }
    }
    const here = alive(state);
    purse.coins = purse.coins.filter((coin) => {
      if (coin.wait === 0) {
        let taker: Body | null = null;
        let near = REACH;
        for (const body of here) {
          const d = Math.hypot(body.x - coin.x, body.z - coin.z);
          if (d < near && coin.y > body.y - 0.5 && coin.y < body.y + 1.7) {
            taker = body;
            near = d;
          }
        }
        if (taker) {
          taker.count += coin.worth;
          events.push({ kind: 'coin', id: taker.id, worth: coin.worth, x: coin.x, z: coin.z });
          return false;
        }
      }
      return coin.left > 0;
    });
  },
};
