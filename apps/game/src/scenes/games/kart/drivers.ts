import type { DriverKey, DriverSpec } from './types.js';

/** The four toys as drivers: the same characters as the brawl, felt in a corner. */
export const DRIVERS: Readonly<Record<DriverKey, DriverSpec>> = {
  bolt: { key: 'bolt', bars: { speed: 3, accel: 3, drift: 3 }, topSpeed: 24.6, accel: 13, turn: 1.9, drift: 1, weight: 100 },
  mochi: { key: 'mochi', bars: { speed: 5, accel: 1, drift: 2 }, topSpeed: 25.6, accel: 10, turn: 1.78, drift: 0.95, weight: 135 },
  pepper: { key: 'pepper', bars: { speed: 2, accel: 5, drift: 3 }, topSpeed: 24, accel: 17, turn: 2.15, drift: 1.02, weight: 78 },
  anchor: { key: 'anchor', bars: { speed: 3, accel: 3, drift: 5 }, topSpeed: 24.2, accel: 12.5, turn: 1.92, drift: 1.25, weight: 112 },
};
