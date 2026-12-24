import { RADIUS, alive, knockOut, random, type GameRules, type Party } from '../body.js';
import { TICK_HZ, type PartyEvent, type SumoState } from '../types.js';

/** The floor's radius after each step, and when in seconds it steps. */
const STEPS: ReadonlyArray<readonly [number, number]> = [
  [10, 8.6],
  [16, 7.2],
  [22, 5.8],
  [28, 4.4],
  [34, 3.2],
  [40, 2],
];
export const WARNING = 2 * TICK_HZ;
export const START_RADIUS = 9.6;
/** Lunges start a little soft, so nobody is flung off before finding their feet. */
const SOFT = 6.5;
const HARD_AT = 25 * TICK_HZ;

export const sumo: GameRules = {
  seconds: 45,
  counting: false,
  knock: 11.5,
  walls: false,
  ring: 4,
  power: (state) => SOFT + (sumo.knock - SOFT) * Math.min(1, state.clock / HARD_AT),
  setup: (): SumoState => ({ key: 'sumo', radius: START_RADIUS, warn: 0, next: START_RADIUS }),
  floor: (state, x, z) => Math.hypot(x, z) <= (state.game as SumoState).radius,
  step(state: Party, events: PartyEvent[]): void {
    const ring = state.game as SumoState;
    ring.warn = 0;
    for (const [second, radius] of STEPS) {
      const at = second * TICK_HZ;
      if (state.clock >= at) {
        if (ring.radius > radius) {
          ring.radius = radius;
          events.push({ kind: 'shrink', radius });
        }
      } else if (state.clock >= at - WARNING) {
        ring.warn = at - state.clock;
        ring.next = radius;
      }
    }
    for (const body of alive(state)) {
      if (body.y < -0.8) knockOut(state, body, events);
    }
  },
  spot(state) {
    const a = random(state) * Math.PI * 2;
    const d = random(state) * Math.max(0, (state.game as SumoState).radius - 2 * RADIUS);
    return { x: Math.cos(a) * d, z: Math.sin(a) * d };
  },
};
