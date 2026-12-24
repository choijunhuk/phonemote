import { alive, type Body, type GameRules, type Party } from '../body.js';
import { CELL_SIZE, TRAY, type PaintCell, type PaintState, type PartyEvent } from '../types.js';

const HALF = Math.ceil(TRAY / CELL_SIZE);
const SPAN = 2 * HALF;

/** Cells whose middle is on the tray, and where each sits in the square grid. */
function grid(): { cells: PaintCell[]; index: Int16Array } {
  const cells: PaintCell[] = [];
  const index = new Int16Array(SPAN * SPAN).fill(-1);
  for (let j = 0; j < SPAN; j += 1) {
    for (let i = 0; i < SPAN; i += 1) {
      const x = (i - HALF + 0.5) * CELL_SIZE;
      const z = (j - HALF + 0.5) * CELL_SIZE;
      if (Math.hypot(x, z) > TRAY) continue;
      index[j * SPAN + i] = cells.length;
      cells.push({ x, z, owner: 0 });
    }
  }
  return { cells, index };
}

const INDEX = grid().index;

export function cellAt(x: number, z: number): number {
  const i = Math.floor(x / CELL_SIZE) + HALF;
  const j = Math.floor(z / CELL_SIZE) + HALF;
  return i < 0 || j < 0 || i >= SPAN || j >= SPAN ? -1 : (INDEX[j * SPAN + i] as number);
}

function colour(state: Party, body: Body, events: PartyEvent[]): void {
  const game = state.game as PaintState;
  const i = cellAt(body.x, body.z);
  const cell = game.cells[i];
  if (!cell || cell.owner === body.id) return;
  const loser = state.runners.find((r) => r.id === cell.owner);
  if (loser) loser.count -= 1;
  cell.owner = body.id;
  body.count += 1;
  events.push({ kind: 'paint', id: body.id, cell: i });
}

export const paint: GameRules = {
  seconds: 30,
  counting: true,
  knock: 9,
  walls: true,
  setup: (): PaintState => ({ key: 'paint', cells: grid().cells }),
  step(state: Party, events: PartyEvent[]): void {
    // A lunge paints what it crosses, airborne or not.
    for (const body of alive(state)) if (body.grounded || body.lunge > 0) colour(state, body, events);
  },
};
