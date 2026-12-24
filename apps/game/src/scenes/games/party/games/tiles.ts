import { alive, knockOut, random, type GameRules, type Party } from '../body.js';
import { TICK_HZ, TILE_SIZE, TRAY, type PartyEvent, type Tile, type TilesState } from '../types.js';

/** Ticks of standing a tile takes before it goes. */
export const SHAKE = 36;
/** From here on tiles give way by themselves, faster and faster, so it always ends. */
const CRUMBLE_AT = 20 * TICK_HZ;
const CRUMBLE_WARN = 60;
/** The floor wears at half speed while everybody is still setting off. */
const GENTLE = 4 * TICK_HZ;

interface Floor extends TilesState {
  /** Tiles that are giving way on their own. */
  readonly doomed: boolean[];
  due: number;
}

const ROOT3 = Math.sqrt(3);
const HALF = Math.ceil(TRAY / (1.5 * TILE_SIZE)) + 1;

function grid(): { tiles: Tile[]; index: Map<number, number> } {
  const tiles: Tile[] = [];
  const index = new Map<number, number>();
  for (let r = -HALF; r <= HALF; r += 1) {
    for (let q = -2 * HALF; q <= 2 * HALF; q += 1) {
      const x = TILE_SIZE * ROOT3 * (q + r / 2);
      const z = TILE_SIZE * 1.5 * r;
      // Far enough out that there is floor everywhere a body can stand.
      if (Math.hypot(x, z) > TRAY + 0.4) continue;
      index.set(key(q, r), tiles.length);
      tiles.push({ x, z, mood: 'whole', left: SHAKE });
    }
  }
  return { tiles, index };
}

const key = (q: number, r: number): number => (r + 64) * 128 + q + 64;
const INDEX = grid().index;

/** The tile under a spot, or -1. Rounds in cube coordinates. */
export function tileAt(x: number, z: number): number {
  const fr = z / (1.5 * TILE_SIZE);
  const fq = x / (ROOT3 * TILE_SIZE) - fr / 2;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(-fq - fr);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s + fq + fr);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return INDEX.get(key(q, r)) ?? -1;
}

const solid = (floor: TilesState, x: number, z: number): boolean => {
  const tile = floor.tiles[tileAt(x, z)];
  return tile !== undefined && tile.mood !== 'gone';
};

function wear(floor: Floor, i: number, events: PartyEvent[]): void {
  const tile = floor.tiles[i] as Tile;
  tile.left -= 1;
  if (tile.left > 0) return;
  tile.mood = 'gone';
  tile.left = 0;
  events.push({ kind: 'drop', tile: i });
}

export const tiles: GameRules = {
  seconds: 45,
  counting: false,
  knock: 9,
  walls: true,
  setup(): TilesState {
    const { tiles: list } = grid();
    const floor: Floor = { key: 'tiles', tiles: list, doomed: list.map(() => false), due: 0 };
    return floor;
  },
  floor: (state, x, z) => solid(state.game as TilesState, x, z),
  step(state: Party, events: PartyEvent[]): void {
    const floor = state.game as Floor;
    const stood = new Set<number>();
    for (const body of alive(state)) {
      if (body.grounded) stood.add(tileAt(body.x, body.z));
      // Below the floor there is no way back.
      if (body.y < -0.8) knockOut(state, body, events);
    }
    floor.tiles.forEach((tile, i) => {
      if (tile.mood === 'gone') return;
      if (stood.has(i) && tile.mood === 'whole') {
        tile.mood = 'shaking';
        events.push({ kind: 'crack', tile: i });
      }
      const worn = stood.has(i) && (state.clock > GENTLE || state.clock % 2 === 0);
      if (floor.doomed[i] || worn) wear(floor, i, events);
    });
    if (state.clock < CRUMBLE_AT) return;
    // Tiles a second: a few at first, the whole floor inside twenty seconds.
    floor.due += (2 + (state.clock - CRUMBLE_AT) / TICK_HZ) / TICK_HZ;
    while (floor.due >= 1) {
      floor.due -= 1;
      const left = floor.tiles.flatMap((t, i) => (t.mood !== 'gone' && !floor.doomed[i] ? [i] : []));
      if (left.length === 0) return;
      const i = left[Math.floor(random(state) * left.length)] as number;
      const tile = floor.tiles[i] as Tile;
      floor.doomed[i] = true;
      // One that is worn already does not last longer for it.
      if (tile.mood === 'whole') {
        events.push({ kind: 'crack', tile: i });
        tile.left = CRUMBLE_WARN;
      }
      tile.mood = 'shaking';
    }
  },
  spot(state) {
    const whole = (state.game as TilesState).tiles.filter(
      (t) => t.mood === 'whole' && Math.hypot(t.x, t.z) < TRAY - 1,
    );
    return whole[Math.floor(random(state) * whole.length)] ?? { x: 0, z: 0 };
  },
};
