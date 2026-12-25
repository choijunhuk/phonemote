import { CLEARANCE, SPEED, alive, knockOut, random, type Body, type GameRules, type Party } from '../body.js';
import { TICK_HZ, type Bomb, type BombState, type PartyEvent } from '../types.js';

export const HOLDER_SPEED = SPEED * 1.1;
export const PASS_LOCK = TICK_HZ / 2;
/** How long the bomb cannot go straight back to whoever handed it over. */
export const NO_RETURN = TICK_HZ * 1.5;
const TOUCH = 1.05;
/** A breath between one lot of bombs and the next. */
const PAUSE = TICK_HZ / 2;

export interface Live extends Bomb {
  from: number | null;
  back: number;
}

interface Table extends BombState {
  bombs: Live[];
  wave: number;
  wait: number;
}

export const fuseTicks = (wave: number): number => Math.max(6, 12 - 2 * wave) * TICK_HZ;

/** Hands out a fresh lot: one for every four still in. */
function deal(state: Party): void {
  const table = state.game as Table;
  const fuse = fuseTicks(table.wave);
  table.wave += 1;
  const free = alive(state);
  const count = Math.ceil(free.length / 4);
  for (let i = 0; i < count; i += 1) {
    const [holder] = free.splice(Math.floor(random(state) * free.length), 1);
    table.bombs.push({ holder: (holder as Body).id, left: fuse, fuse, lock: PASS_LOCK, from: null, back: 0 });
  }
}

export const bomb: GameRules = {
  seconds: 60,
  counting: false,
  knock: 9,
  walls: true,
  setup: (): BombState => ({ key: 'bomb', bombs: [], wave: 0, wait: 0 }) as Table,
  speed: (state, body) =>
    (state.game as BombState).bombs.some((b) => b.holder === body.id) ? HOLDER_SPEED : SPEED,
  step(state: Party, events: PartyEvent[]): void {
    const table = state.game as Table;
    const here = alive(state);
    for (const b of table.bombs) {
      let holder = here.find((r) => r.id === b.holder);
      // Its holder left: somebody else gets what is left of the fuse.
      if (!holder) {
        // Whoever is left on their own has won.
        if (here.length === 1 && state.mode !== 'practice') continue;
        const free = here.filter((r) => !table.bombs.some((o) => o.holder === r.id));
        holder = free[Math.floor(random(state) * free.length)];
        if (!holder) continue;
        b.holder = holder.id;
        b.lock = PASS_LOCK;
        b.from = null;
      }
      if (b.back > 0) b.back -= 1;
      if (b.lock > 0) b.lock -= 1;
      else {
        const carrier: Body = holder;
        const next = here.find(
          (r) =>
            r !== carrier &&
            !(b.back > 0 && r.id === b.from) &&
            !table.bombs.some((o) => o.holder === r.id) &&
            Math.abs(r.y - carrier.y) < CLEARANCE &&
            Math.hypot(r.x - carrier.x, r.z - carrier.z) < TOUCH,
        );
        if (next) {
          events.push({ kind: 'pass', from: b.holder, to: next.id });
          b.from = b.holder;
          b.holder = next.id;
          b.lock = PASS_LOCK;
          b.back = NO_RETURN;
          holder = next;
        }
      }
      b.left -= 1;
      if (b.left > 0) continue;
      events.push({ kind: 'boom', id: holder.id, x: holder.x, z: holder.z });
      knockOut(state, holder, events);
      here.splice(here.indexOf(holder), 1);
    }
    table.bombs = table.bombs.filter((b) => b.left > 0 && here.some((r) => r.id === b.holder));
    if (table.bombs.length > 0 || here.length === 0) {
      table.wait = 0;
      return;
    }
    // Alone there is nobody to play against, but practice still wants a bomb.
    if (here.length === 1 && state.mode !== 'practice') return;
    table.wait += 1;
    if (table.wait >= PAUSE || table.wave === 0) deal(state);
  },
};
