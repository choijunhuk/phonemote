import { describe, expect, it } from 'vitest';
import { addPerson, createKartSelect, entrantsOf, removePerson, stepKartSelect, type SelectPad } from '../select.js';
import { GAMES } from '../../../../games.js';
import type { KartSelectState } from '../types.js';

function step(state: KartSelectState, inputs: Record<number, Partial<SelectPad>> = {}, ticks = 1) {
  const map = new Map(
    Object.entries(inputs).map(([id, p]) => [Number(id), { x: 0, confirm: false, cancel: false, ...p }]),
  );
  return Array.from({ length: ticks }, () => stepKartSelect(state, map)).flat();
}

describe('kart select', () => {
  it('picks drivers, then a track, then counts down to one start', () => {
    const state = createKartSelect('versus', [1, 2]);
    step(state, { 2: { x: -1 } });
    expect(state.slots.map((s) => s.cursor)).toEqual(['bolt', 'bolt']);
    step(state, { 1: { confirm: true }, 2: { confirm: true } });
    // The press that finished the drivers does not also choose the track.
    expect(state).toMatchObject({ step: 'track', startIn: null });
    step(state, { 2: { x: 1 } });
    expect(state.track).toBe('night');
    step(state, { 2: { confirm: true } });
    expect(state.startIn).toBeNull();
    const events = step(state, { 1: { confirm: true } });
    events.push(...step(state, {}, 120));
    expect(events.filter((e) => e.kind === 'start')).toHaveLength(1);
  });

  it('cancels the countdown, then goes back to drivers', () => {
    const state = createKartSelect('solo', [1]);
    step(state, { 1: { confirm: true } });
    step(state);
    step(state, { 1: { confirm: true } });
    step(state, { 1: { cancel: true } });
    expect(state).toMatchObject({ step: 'track', startIn: null });
    step(state, { 1: { cancel: true } });
    expect(state.step).toBe('driver');
    expect(state.slots[0]!.ready).toBe(false);
  });

  it('fills six seats, people first', () => {
    const solo = entrantsOf(createKartSelect('solo', [7, 8]));
    expect(solo).toHaveLength(6);
    expect(solo.map((e) => e.cpu)).toEqual([false, true, true, true, true, true]);
    expect(new Set(solo.map((e) => e.id)).size).toBe(6);
    expect(entrantsOf(createKartSelect('versus', [7, 8])).filter((e) => !e.cpu)).toHaveLength(2);
    expect(entrantsOf(createKartSelect('practice', [7]))).toHaveLength(1);
  });

  it('takes phones joining and leaving', () => {
    const state = createKartSelect('versus', [1]);
    step(state, { 1: { confirm: true } });
    expect(addPerson(state, 2)).toBe(true);
    expect(state.step).toBe('driver');
    for (let id = 3; id <= 6; id += 1) addPerson(state, id);
    expect(addPerson(state, 7)).toBe(false);
    removePerson(state, 3);
    addPerson(state, 7);
    expect(state.slots.map((s) => s.id)).toEqual([1, 2, 7, 4, 5, 6]);
  });

  it('seats everybody the lobby lets in, in every mode', () => {
    const { modes } = GAMES.find((game) => game.key === 'kart')!;
    for (const { key, maxPlayers } of modes) {
      const people = Array.from({ length: maxPlayers }, (_, i) => i + 1);
      const { slots } = createKartSelect(key as KartSelectState['mode'], people);
      expect(slots.map((s) => s.id), key).toEqual(people);
    }
  });

  it('moves a row with up and down, and starts on the toy somebody was last', () => {
    const state = createKartSelect('versus', [1], () => 'mochi');
    expect(state.slots[0]!.cursor).toBe('mochi');
    step(state, { 1: { y: -1 } });
    expect(state.slots[0]!.cursor).toBe('waddle');
    step(state, { 1: {} });
    step(state, { 1: { y: 1 } });
    expect(state.slots[0]!.cursor).toBe('mochi');
  });

  it('never lets two people take the same toy', () => {
    const state = createKartSelect('versus', [1, 2, 3], () => 'mochi');
    step(state, { 1: { confirm: true } });
    expect(state.slots.map((s) => s.cursor)).toEqual(['mochi', 'pepper', 'pepper']);
    // Back over the one that is gone.
    step(state, { 2: { x: -1 } });
    expect(state.slots[1]!.cursor).toBe('bolt');
    step(state, { 2: { confirm: true }, 3: { confirm: true } });
    expect(new Set(state.slots.map((s) => s.cursor)).size).toBe(3);
    addPerson(state, 4, 'mochi');
    expect(state.slots[3]!.cursor).not.toBe('mochi');
  });
});
