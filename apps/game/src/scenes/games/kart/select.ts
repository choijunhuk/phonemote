import { TRACK_KEYS, type DriverKey, type KartSelectState, type RaceConfig, type TrackKey } from './types.js';
import { free, neighbour } from '../brawl/select.js';
import { FIGHTER_KEYS, pickStep } from '../brawl/types.js';

/**
 * Before the race: everybody picks a toy that nobody else has taken, then
 * anybody flips the track and the first person says go.
 */

/** `x` and `y` are the stick's level, a wheel has no `y`; the buttons are edges. */
export interface SelectPad {
  readonly x: number;
  readonly y?: number;
  readonly confirm: boolean;
  readonly cancel: boolean;
}

export type KartSelectEvent =
  | { readonly kind: 'move' | 'ready' | 'unready' | 'start'; readonly id: number }
  | { readonly kind: 'track'; readonly id: number; readonly track: TrackKey };

export const KARTS = 6;
export const START_TICKS = 60;
const FIRST_REPEAT = 18;
const REPEAT = 8;

type Slot = KartSelectState['slots'][number] & { dir: number; wait: number };

const slotsOf = (state: KartSelectState): Slot[] => state.slots as Slot[];

/** `liked` is the toy each person was last; without it, one per seat. */
export function createKartSelect(
  mode: RaceConfig['mode'],
  people: readonly number[],
  liked?: (id: number) => DriverKey,
): KartSelectState {
  const state: KartSelectState = { mode, slots: [], step: 'driver', track: 'desk', startIn: null };
  for (const id of people) addPerson(state, id, liked?.(id));
  return state;
}

/** A phone joining. It brings everybody back to picking drivers. */
export function addPerson(state: KartSelectState, id: number, liked?: DriverKey): boolean {
  const slots = slotsOf(state);
  const room = state.mode === 'versus' ? KARTS : 1;
  if (slots.length >= room || slots.some((s) => s.id === id)) return false;
  const seat = [0, 1, 2, 3, 4, 5].find((n) => slots.every((s) => s.seat !== n)) as number;
  const cursor = free(state, liked ?? (FIGHTER_KEYS[seat % FIGHTER_KEYS.length] as DriverKey), 1);
  slots.push({ id, seat, cpu: false, cursor, ready: false, dir: 0, wait: 0 });
  slots.sort((a, b) => a.seat - b.seat);
  state.step = 'driver';
  state.startIn = null;
  return true;
}

export function removePerson(state: KartSelectState, id: number): void {
  const index = state.slots.findIndex((s) => s.id === id);
  if (index < 0) return;
  state.slots.splice(index, 1);
  state.startIn = null;
  if (state.slots.length === 0) state.step = 'driver';
}

/** Whether the stick asks for a move this tick: once on a flick, then repeating. */
function flick(slot: Slot, x: number, y: number): number {
  const dir = pickStep(x, y);
  if (dir !== slot.dir) {
    slot.dir = dir;
    slot.wait = FIRST_REPEAT;
    return dir;
  }
  if (dir === 0) return 0;
  slot.wait -= 1;
  if (slot.wait > 0) return 0;
  slot.wait = REPEAT;
  return dir;
}

export function stepKartSelect(state: KartSelectState, inputs: ReadonlyMap<number, SelectPad>): KartSelectEvent[] {
  const events: KartSelectEvent[] = [];
  // Once the countdown has run out the race is starting; nothing changes it.
  if (state.startIn === 0) return events;
  const slots = slotsOf(state);
  const picking = state.step === 'driver';

  for (const slot of slots) {
    const input = inputs.get(slot.id);
    const dir = flick(slot, input?.x ?? 0, picking ? (input?.y ?? 0) : 0);
    if (picking) {
      if (slot.ready) {
        if (input?.cancel) {
          slot.ready = false;
          events.push({ kind: 'unready', id: slot.id });
        }
        continue;
      }
      if (dir !== 0) {
        slot.cursor = free(state, neighbour(slot.cursor, dir), dir < 0 ? -1 : 1);
        events.push({ kind: 'move', id: slot.id });
      }
      if (input?.confirm) {
        slot.ready = true;
        events.push({ kind: 'ready', id: slot.id });
        // Whoever was looking at the same one looks at the next.
        for (const other of slots) if (!other.ready) other.cursor = free(state, other.cursor, 1);
      }
      continue;
    }
    if (input?.cancel) {
      // First stops the countdown; otherwise back to choosing a driver.
      if (state.startIn !== null) state.startIn = null;
      else {
        state.step = 'driver';
        slot.ready = false;
        events.push({ kind: 'unready', id: slot.id });
        return events;
      }
    } else if (state.startIn === null) {
      if (dir !== 0) {
        const n = TRACK_KEYS.length;
        state.track = TRACK_KEYS[(TRACK_KEYS.indexOf(state.track) + dir + n) % n] as TrackKey;
        events.push({ kind: 'track', id: slot.id, track: state.track });
      }
      if (input?.confirm && slot === slots[0]) state.startIn = START_TICKS + 1;
    }
  }

  // The step changes at the end of the tick, so one press never does two things.
  if (picking && slots.length > 0 && slots.every((s) => s.ready)) state.step = 'track';
  if (state.step === 'track' && state.startIn !== null) {
    state.startIn -= 1;
    if (state.startIn === 0) events.push({ kind: 'start', id: (slots[0] as Slot).id });
  }
  return events;
}

/** Six karts: people in seat order, then CPUs. Practice is one person alone. */
export function entrantsOf(state: KartSelectState): RaceConfig['entrants'] {
  const entrants = state.slots.map((s) => ({ id: s.id, key: s.cursor, cpu: false }));
  if (state.mode === 'practice') return entrants;
  for (let i = 1; entrants.length < KARTS; i += 1) {
    // The toy with the fewest karts so far, so the field stays mixed.
    const count = (key: DriverKey): number => entrants.filter((e) => e.key === key).length;
    const key = [...FIGHTER_KEYS].sort((a, b) => count(a) - count(b))[0] as DriverKey;
    entrants.push({ id: -i, key, cpu: true });
  }
  return entrants;
}
