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

/** The player's style wins; the game's `hold` only says how to hold the one-handed one. */
export function padLayout(style: PadStyle, hold: ControllerView['hold']): PadLayout {
  if (style === 'switch') return 'switch';
  // Anything else, a value from a newer game included, is the plain remote.
  return hold === 'wheel' ? 'wheel' : 'remote';
}
