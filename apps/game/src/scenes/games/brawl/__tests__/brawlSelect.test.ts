import { describe, expect, it } from 'vitest';
import { addPerson, createSelect, entrantsOf, removePerson, stepSelect, type SelectEvent } from '../select.js';
import { GAMES } from '../../../../games.js';
import { NO_INPUT, type PadInput, type SelectState } from '../types.js';

const pad = (part: Partial<PadInput> = {}): PadInput => ({ ...NO_INPUT, ...part });

function run(state: SelectState, ticks: number, input: Record<number, Partial<PadInput>> = {}): SelectEvent[] {
  const inputs = new Map(Object.entries(input).map(([id, part]) => [Number(id), pad(part)]));
  const events: SelectEvent[] = [];
  for (let i = 0; i < ticks; i += 1) events.push(...stepSelect(state, inputs));
  return events;
}

const slot = (state: SelectState, id: number) => state.slots.find((s) => s.id === id)!;
const keys = (state: SelectState) => entrantsOf(state).map((e) => e.key);

describe('select', () => {
  it('fills the seats each mode wants', () => {
    expect(createSelect('versus', [7, 8]).slots.map((s) => s.cpu)).toEqual([false, false]);
    expect(createSelect('solo', [7]).slots.map((s) => s.cpu)).toEqual([false, true, true, true]);
    expect(createSelect('practice', [7, 8]).slots.map((s) => s.cpu)).toEqual([false, false, true]);
  });

  it('moves once on a flick, then repeats while held', () => {
    const state = createSelect('versus', [1]);
    expect(run(state, 17, { 1: { x: 1 } })).toHaveLength(1);
    expect(run(state, 2, { 1: { x: 1 } })).toHaveLength(1);
    expect(run(state, 16, { 1: { x: 1 } })).toHaveLength(2);
  });

  it('skips a fighter somebody has taken, and moves cursors off it', () => {
    const state = createSelect('versus', [1, 2]);
    run(state, 1, { 2: { x: -1 } });
    expect(slot(state, 2).cursor).toBe(slot(state, 1).cursor);
    run(state, 1, { 1: { attack: true } });
    expect(slot(state, 2).cursor).not.toBe(slot(state, 1).cursor);
    for (let i = 0; i < 8; i += 1) {
      run(state, 1, { 2: { x: i % 2 ? 0 : -1 } });
      expect(slot(state, 2).cursor).not.toBe(slot(state, 1).cursor);
    }
  });

  it('has CPUs pick free fighters, then counts down to one start', () => {
    const state = createSelect('solo', [1]);
    expect(run(state, 100).filter((e) => e.kind === 'ready')).toHaveLength(0);
    const events = run(state, 1, { 1: { attack: true } });
    events.push(...run(state, 200));
    expect(events.filter((e) => e.kind === 'ready')).toHaveLength(4);
    expect(events.filter((e) => e.kind === 'start')).toHaveLength(1);
    expect(new Set(keys(state)).size).toBe(4);
  });

  it('does not start a fight between one person and nobody', () => {
    const state = createSelect('versus', [1, 2]);
    run(state, 1, { 1: { attack: true } });
    run(state, 1, { 2: { attack: true } });
    run(state, 5);
    expect(state.startIn).not.toBeNull();
    removePerson(state, 2);
    expect(run(state, 400).filter((e) => e.kind === 'start')).toHaveLength(0);
    expect(state.startIn).toBeNull();
    addPerson(state, 3);
    run(state, 1, { 3: { attack: true } });
    expect(run(state, 400).filter((e) => e.kind === 'start')).toHaveLength(1);
  });

  it('gives a fighter two people pick at once to one, and leaves the other choosing', () => {
    const state = createSelect('versus', [1, 2]);
    slot(state, 2).cursor = slot(state, 1).cursor;
    run(state, 1, { 1: { attack: true }, 2: { attack: true } });
    expect(slot(state, 1).ready).toBe(true);
    expect(slot(state, 2).ready).toBe(false);
    expect(slot(state, 2).cursor).not.toBe(slot(state, 1).cursor);
  });

  it('cancels the countdown when somebody takes it back', () => {
    const state = createSelect('solo', [1]);
    run(state, 1, { 1: { attack: true } });
    run(state, 60);
    expect(state.startIn).not.toBeNull();
    const events = run(state, 1, { 1: { jump: true } });
    expect(events.filter((e) => e.kind === 'unready')).toHaveLength(4);
    expect(state.startIn).toBeNull();
    expect(run(state, 200).some((e) => e.kind === 'start')).toBe(false);
  });

  it('takes phones joining and leaving', () => {
    const state = createSelect('versus', [1]);
    run(state, 1, { 1: { attack: true } });
    run(state, 5);
    expect(addPerson(state, 2)).toBe(true);
    expect(state.startIn).toBeNull();
    expect(slot(state, 2).cursor).not.toBe(slot(state, 1).cursor);
    addPerson(state, 3);
    addPerson(state, 4);
    expect(addPerson(state, 5)).toBe(false);
    removePerson(state, 2);
    addPerson(state, 5);
    expect(entrantsOf(state).map((e) => e.id)).toEqual([1, 5, 3, 4]);
  });

  it('keeps a CPU after the people in practice', () => {
    const state = createSelect('practice', [1]);
    expect(addPerson(state, 2)).toBe(true);
    expect(entrantsOf(state).map((e) => [e.id, e.cpu])).toEqual([
      [1, false],
      [2, false],
      [-1, true],
    ]);
  });

  it('seats everybody the lobby lets in, in every mode', () => {
    const { modes } = GAMES.find((game) => game.key === 'brawl')!;
    for (const { key, maxPlayers } of modes) {
      const people = Array.from({ length: maxPlayers }, (_, i) => i + 1);
      const { slots } = createSelect(key as SelectState['mode'], people);
      expect(slots.filter((s) => !s.cpu).map((s) => s.id), key).toEqual(people);
    }
  });

  it('fills up to four with CPUs whoever is there', () => {
    for (const people of [[1], [1, 2], [1, 2, 3]]) {
      const { slots } = createSelect('solo', people);
      expect(slots).toHaveLength(4);
      expect(slots.filter((s) => s.cpu)).toHaveLength(4 - people.length);
    }
  });

  it('moves a row with up and down, and starts on the toy somebody was last', () => {
    const state = createSelect('versus', [1], () => 'mochi');
    expect(slot(state, 1).cursor).toBe('mochi');
    run(state, 1, { 1: { y: -1 } });
    expect(slot(state, 1).cursor).toBe('waddle');
    run(state, 1, { 1: {} });
    run(state, 1, { 1: { y: 1 } });
    expect(slot(state, 1).cursor).toBe('mochi');
  });
});
