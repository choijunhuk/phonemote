import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The scenes only need something to extend here; nothing is drawn.
vi.mock('phaser', () => ({ default: { Scene: class {}, Scenes: { Events: {} }, Core: { Events: {} } } }));

import { session } from '../../../session.js';
import { createParty } from '../party/rules.js';
import type { PartyState } from '../party/types.js';
import { Party } from '../Party.js';
import { PointerTest } from '../PointerTest.js';

/** A phone leaves for good, and the next one is given its number. */

interface PartyInside {
  screen: string;
  state: PartyState | null;
  view: { tick(): void };
  buzz(id: number, pattern: number[]): void;
  onRoster(): void;
  tickPlay(): void;
  react(event: { kind: 'out'; id: number; by: null }, state: PartyState): void;
  phoneView(player: (typeof session.players)[number]): { headline?: string };
}

const join = (id: number): void => session.addLocalPlayer({ id, name: `n${id}`, color: '#ffffff' });
const drop = (id: number): void => (session as unknown as { markAbsent(id: number): void }).markAbsent(id);
const leaveForGood = (id: number): void => {
  drop(id);
  vi.advanceTimersByTime(11_000);
};
const view = (scene: PartyInside, id: number): string | undefined =>
  scene.phoneView(session.players.find((player) => player.id === id)!).headline;

function party(people: number[], screen: 'play' | 'results'): PartyInside {
  const scene = new Party() as unknown as PartyInside;
  scene.screen = screen;
  scene.view = { tick: () => {} };
  scene.state = createParty({
    mode: 'versus',
    seed: 1,
    entrants: [...people.map((id) => ({ id, key: 'mochi' as const, cpu: false })), { id: 101, key: 'rex', cpu: true }],
  });
  for (const runner of scene.state.runners) Object.assign(runner, { total: 7, place: 2 });
  scene.onRoster();
  return scene;
}

beforeEach(() => {
  vi.useFakeTimers();
  join(1);
  join(2);
});
afterEach(() => {
  for (const { id } of session.players) leaveForGood(id);
  vi.useRealTimers();
});

it('shows a newcomer nobody else’s result', () => {
  const scene = party([1, 2], 'results');
  expect(view(scene, 2)).toContain('7점');
  leaveForGood(2);
  scene.onRoster();
  join(2);
  scene.onRoster();
  expect(view(scene, 2)).toBe('끝');
  expect(view(scene, 1)).toContain('7점');
});

it('keeps the match of somebody whose phone is away for a moment', () => {
  const scene = party([1, 2], 'play');
  drop(2);
  scene.onRoster();
  scene.tickPlay();
  join(2);
  scene.onRoster();
  scene.tickPlay();
  expect(scene.state?.runners.find((runner) => runner.id === 2)?.cpu).toBe(false);
});

it('lets a newcomer watch, without the knocks of the CPU that plays on', () => {
  const scene = party([1, 2], 'play');
  leaveForGood(2);
  scene.onRoster();
  join(2);
  scene.onRoster();
  scene.tickPlay();
  expect(scene.state?.runners.find((runner) => runner.id === 2)?.cpu).toBe(true);
  expect(view(scene, 2)).toBe('구경 중');
  const buzz = vi.spyOn(scene, 'buzz');
  scene.react({ kind: 'out', id: 2, by: null }, scene.state!);
  expect(buzz).not.toHaveBeenCalled();
  scene.react({ kind: 'out', id: 1, by: null }, scene.state!);
  expect(buzz).toHaveBeenCalled();
});

it('goes back to choosing when everybody who played has left and somebody new is here', () => {
  leaveForGood(2);
  const scene = party([1], 'play');
  leaveForGood(1);
  scene.onRoster();
  scene.tickPlay();
  expect(scene.screen).toBe('play');
  join(1);
  scene.onRoster();
  scene.tickPlay();
  expect(scene.screen).toBe('select');
});

it('counts a newcomer’s balloons from nothing, and keeps those of a phone that comes back', () => {
  const scene = new PointerTest() as unknown as {
    world: unknown;
    hud: unknown;
    aims: Map<number, { score: number }>;
    aimOf(): unknown;
    seat(): void;
  };
  const actor = () => ({ group: { position: { set: () => {} } }, snap: () => {} });
  scene.world = { ready: true, portraits: new Proxy({}, { get: () => true }), cast: actor, dismiss: () => {} };
  scene.hud = {};
  scene.aimOf = () => ({ score: 0, crosshair: { remove: () => {} } });
  scene.seat();
  scene.aims.get(2)!.score = 5;
  drop(2);
  scene.seat();
  join(2);
  scene.seat();
  expect(scene.aims.get(2)!.score).toBe(5);
  drop(2);
  scene.seat();
  vi.advanceTimersByTime(11_000);
  scene.seat();
  join(2);
  scene.seat();
  expect(scene.aims.get(2)!.score).toBe(0);
});
