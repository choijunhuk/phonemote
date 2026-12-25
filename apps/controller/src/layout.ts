import type { ControllerView } from '@phonemote/protocol';

/** Which arrangement of the action pad is on screen, kept free of the DOM so it can be tested. */

export type PadStyle = 'switch' | 'wii';
/** `remote` and `wheel` are the two ways of holding the one-handed style. */
export type PadLayout = 'switch' | 'remote' | 'wheel';
export type PadButton = 'A' | 'B' | 'TRIGGER' | 'MINUS';

export const LAYOUT_BUTTONS: Record<PadLayout, readonly PadButton[]> = {
  switch: ['MINUS', 'TRIGGER', 'A', 'B'],
  remote: ['MINUS', 'TRIGGER'],
  wheel: ['MINUS', 'TRIGGER', 'A', 'B'],
};

/** How far onto the other short edge before the wheel is drawn the other way up. */
const FLIP = 0.5;
const FLAT = 0.35;

/**
 * Which short edge of a phone held as a wheel is on top, from its raw
 * orientation in degrees: false for the right-hand edge, true for the left.
 * Keeps `previous` unless clearly otherwise. Only for drawing the pad the right
 * way up on a page that rotation lock keeps upright; steering is the game's.
 */
export function wheelFlipped(beta: number, gamma: number, previous: boolean): boolean {
  const b = (beta * Math.PI) / 180;
  const x = -Math.cos(b) * Math.sin((gamma * Math.PI) / 180);
  // In the screen's plane; near flat on a table neither edge is on top.
  const flat = Math.hypot(x, Math.sin(b));
  const upX = flat > FLAT ? x / flat : 0;
  return previous ? upX < FLIP : upX < -FLIP;
}

/** The player's style wins; the game's `hold` only says how to hold the one-handed one. */
export function padLayout(style: PadStyle, hold: ControllerView['hold']): PadLayout {
  if (style === 'switch') return 'switch';
  // Anything else, a value from a newer game included, is the plain remote.
  return hold === 'wheel' ? 'wheel' : 'remote';
}
