import type { DriverKey, DriverSpec } from './types.js';

/** The ten toys as drivers: the same characters as the brawl, felt in a corner.
 * Top speeds are close together on purpose: equal bots finish between 3.3 and 3.8 on average. */
export const DRIVERS: Readonly<Record<DriverKey, DriverSpec>> = {
  bolt: { key: 'bolt', bars: { speed: 3, accel: 3, drift: 3 }, topSpeed: 24.71, accel: 13, turn: 1.9, drift: 1, weight: 100 },
  mochi: { key: 'mochi', bars: { speed: 5, accel: 1, drift: 2 }, topSpeed: 24.99, accel: 10, turn: 1.78, drift: 0.95, weight: 135 },
  pepper: { key: 'pepper', bars: { speed: 2, accel: 5, drift: 3 }, topSpeed: 24.4, accel: 17, turn: 2.15, drift: 1.02, weight: 78 },
  anchor: { key: 'anchor', bars: { speed: 3, accel: 3, drift: 5 }, topSpeed: 24.58, accel: 12.5, turn: 1.92, drift: 1.25, weight: 112 },
  prickle: { key: 'prickle', bars: { speed: 4, accel: 2, drift: 3 }, topSpeed: 24.8, accel: 11.5, turn: 1.86, drift: 1.03, weight: 110 },
  scoop: { key: 'scoop', bars: { speed: 2, accel: 4, drift: 4 }, topSpeed: 24.5, accel: 15, turn: 2.06, drift: 1.12, weight: 86 },
  waddle: { key: 'waddle', bars: { speed: 4, accel: 2, drift: 4 }, topSpeed: 24.8, accel: 12, turn: 1.88, drift: 1.16, weight: 118 },
  rex: { key: 'rex', bars: { speed: 5, accel: 2, drift: 1 }, topSpeed: 24.97, accel: 11, turn: 1.8, drift: 0.92, weight: 128 },
  ginger: { key: 'ginger', bars: { speed: 2, accel: 4, drift: 3 }, topSpeed: 24.5, accel: 15, turn: 2.02, drift: 1.05, weight: 88 },
  carton: { key: 'carton', bars: { speed: 4, accel: 3, drift: 2 }, topSpeed: 24.77, accel: 13, turn: 1.84, drift: 0.97, weight: 122 },
};
