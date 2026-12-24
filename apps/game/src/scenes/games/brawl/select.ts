import {
  FIGHTER_KEYS,
  NO_INPUT,
  pickStep,
  type BrawlConfig,
  type FighterKey,
  type PadInput,
  type SelectSlot,
  type SelectState,
} from './types.js';

/**
 * Choosing a fighter: stick to move, A to take it, jump to give it back.
 *
 * A taken fighter is skipped, so four seats are always four different toys. The
 * CPUs wait for every person and then take what is left.
 */

export type SelectEvent = { readonly kind: 'move' | 'ready' | 'unready' | 'start'; readonly id: number };

const SEATS = 4;
const FIRST_REPEAT = 18;
const REPEAT = 8;
export const START_TICKS = 60;
/** CPUs pick one at a time, slowly enough to be seen. */
const CPU_PICK_TICKS = 12;

interface Slot extends SelectSlot {
  /** The step the stick is asking for, and ticks until it moves the cursor again. */
  dir: number;
  wait: number;
}

const slotsOf = (state: SelectState): Slot[] => state.slots as Slot[];

function makeSlot(id: number, seat: number, cpu: boolean): Slot {
  const cursor = FIGHTER_KEYS[seat] as FighterKey;
  return { id, seat, cpu, cursor, ready: false, dir: 0, wait: 0 };
}

/** `liked` is the toy each person was last; without it, one per seat. */
export function createSelect(
  mode: BrawlConfig['mode'],
  people: readonly number[],
  liked?: (id: number) => FighterKey,
): SelectState {
  const state: SelectState = { mode, slots: [], startIn: null };
  for (const id of people) addPerson(state, id, liked?.(id));
  fillCpus(state);
  return state;
}

/** Gives CPUs the seats people left over, as many as the mode wants. */
function fillCpus(state: SelectState): void {
  const slots = slotsOf(state);
  const people = slots.filter((s) => !s.cpu);
  const count = state.mode === 'solo' ? SEATS - people.length : state.mode === 'practice' ? 1 : 0;
  slots.splice(0, slots.length, ...people);
  for (let i = 0; i < count; i += 1) {
    const seat = [0, 1, 2, 3].find((n) => slots.every((s) => s.seat !== n));
    if (seat === undefined) break;
    const slot = makeSlot(-1 - i, seat, true);
    slot.cursor = free(state, slot.cursor, 1);
    slots.push(slot);
  }
  slots.sort((a, b) => a.seat - b.seat);
}

/** A phone joining. False when the mode has no room for it. */
export function addPerson(state: SelectState, id: number, liked?: FighterKey): boolean {
  const slots = slotsOf(state);
  const people = slots.filter((s) => !s.cpu);
  // The other two modes always keep a seat for a CPU.
  const room = state.mode === 'versus' ? SEATS : SEATS - 1;
  if (people.length >= room || people.some((s) => s.id === id)) return false;
  const seat = [0, 1, 2, 3].find((n) => people.every((s) => s.seat !== n)) as number;
  const slot = makeSlot(id, seat, false);
  slot.cursor = free(state, liked ?? slot.cursor, 1);
  slots.splice(0, slots.length, ...people, slot);
  state.startIn = null;
  fillCpus(state);
  return true;
}

export function removePerson(state: SelectState, id: number): void {
  const slots = slotsOf(state);
  const index = slots.findIndex((s) => !s.cpu && s.id === id);
  if (index < 0) return;
  slots.splice(index, 1);
  state.startIn = null;
  fillCpus(state);
}

/** What both select screens have: people, what they look at, and whether they took it. */
interface Picking {
  readonly slots: ReadonlyArray<{ readonly cursor: FighterKey; readonly ready: boolean }>;
}

function taken(state: Picking, key: FighterKey): boolean {
  return state.slots.some((s) => s.ready && s.cursor === key);
}

/** The first fighter nobody has, looking from `from` in `step`'s direction. */
export function free(state: Picking, from: FighterKey, step: 1 | -1): FighterKey {
  const n = FIGHTER_KEYS.length;
  const start = FIGHTER_KEYS.indexOf(from);
  for (let i = 0; i < n; i += 1) {
    const key = FIGHTER_KEYS[(start + i * step + n * n) % n] as FighterKey;
    if (!taken(state, key)) return key;
  }
  return from;
}

export function neighbour(key: FighterKey, step: number): FighterKey {
  const n = FIGHTER_KEYS.length;
  return FIGHTER_KEYS[(FIGHTER_KEYS.indexOf(key) + step + n) % n] as FighterKey;
}

function take(state: SelectState, slot: Slot, events: SelectEvent[]): void {
  slot.ready = true;
  events.push({ kind: 'ready', id: slot.id });
  for (const other of slotsOf(state)) {
    if (other === slot || other.ready || other.cursor !== slot.cursor) continue;
    other.cursor = free(state, other.cursor, 1);
    events.push({ kind: 'move', id: other.id });
  }
}

function release(slot: Slot, events: SelectEvent[]): void {
  slot.ready = false;
  events.push({ kind: 'unready', id: slot.id });
}

/** One tick of the select screen. */
export function stepSelect(state: SelectState, inputs: ReadonlyMap<number, PadInput>): SelectEvent[] {
  const events: SelectEvent[] = [];
  // Once the countdown has run out the fight is starting; nothing changes it.
  if (state.startIn === 0) return events;
  const slots = slotsOf(state);
  const people = slots.filter((s) => !s.cpu);
  const shown = new Map(people.map((s) => [s, s.cursor]));

  for (const slot of people) {
    // Somebody took this one a moment ago in this same tick: the press was not for the next.
    const bumped = slot.cursor !== shown.get(slot);
    const input = inputs.get(slot.id) ?? NO_INPUT;
    const dir = pickStep(input.x, input.y);
    let moving = false;
    if (dir !== slot.dir) {
      slot.dir = dir;
      slot.wait = FIRST_REPEAT;
      moving = dir !== 0;
    } else if (dir !== 0) {
      slot.wait -= 1;
      if (slot.wait <= 0) {
        slot.wait = REPEAT;
        moving = true;
      }
    }
    if (slot.ready) {
      if (input.jump) release(slot, events);
      continue;
    }
    if (moving && dir !== 0) {
      const next = free(state, neighbour(slot.cursor, dir), dir < 0 ? -1 : 1);
      if (next !== slot.cursor) {
        slot.cursor = next;
        events.push({ kind: 'move', id: slot.id });
      }
    }
    if (input.attack && !bumped && !taken(state, slot.cursor)) take(state, slot, events);
  }

  const cpus = slots.filter((s) => s.cpu);
  const enough = people.length >= (state.mode === 'versus' ? 2 : 1);
  if (!enough || !people.every((s) => s.ready)) {
    state.startIn = null;
    for (const cpu of cpus) if (cpu.ready) release(cpu, events);
    for (const cpu of cpus) cpu.wait = CPU_PICK_TICKS;
    return events;
  }
  const next = cpus.find((s) => !s.ready);
  if (next) {
    next.wait -= 1;
    if (next.wait <= 0) {
      next.cursor = free(state, next.cursor, 1);
      take(state, next, events);
    }
    return events;
  }
  if (state.startIn === null) {
    state.startIn = START_TICKS;
  } else {
    state.startIn -= 1;
    if (state.startIn === 0) events.push({ kind: 'start', id: (people[0] as Slot).id });
  }
  return events;
}

export function entrantsOf(state: SelectState): BrawlConfig['entrants'] {
  return [...state.slots]
    .sort((a, b) => a.seat - b.seat)
    .map((s) => ({ id: s.id, key: s.cursor, cpu: s.cpu }));
}
