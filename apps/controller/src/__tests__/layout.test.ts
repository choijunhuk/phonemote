import { describe, expect, it } from 'vitest';
import type { ControllerView } from '@phonemote/protocol';
import { LAYOUT_BUTTONS, padLayout, wheelFlipped } from '../layout.js';

describe('wheelFlipped', () => {
  it('follows the short edge that is on top', () => {
    // Upright on its side, top edge to the left: gamma is -90, and the right-hand edge is up.
    expect(wheelFlipped(0, -90, true)).toBe(false);
    expect(wheelFlipped(0, 90, false)).toBe(true);
  });

  it('follows it on a phone leaning well back too', () => {
    expect(wheelFlipped(0, 27, false)).toBe(true);
    expect(wheelFlipped(0, -27, true)).toBe(false);
  });

  it('keeps still in between, and without a sensor', () => {
    for (const was of [true, false]) {
      expect(wheelFlipped(0, 0, was)).toBe(was);
      expect(wheelFlipped(0, was ? -20 : 20, was)).toBe(was);
    }
  });
});

describe('padLayout', () => {
  it('ignores hold in the switch style', () => {
    expect(padLayout('switch', 'wheel')).toBe('switch');
    expect(padLayout('switch', undefined)).toBe('switch');
  });

  it('holds the one-handed style as the view says, a remote by default', () => {
    expect(padLayout('wii', 'wheel')).toBe('wheel');
    expect(padLayout('wii', 'remote')).toBe('remote');
    expect(padLayout('wii', undefined)).toBe('remote');
    expect(padLayout('wii', 'sideways' as ControllerView['hold'])).toBe('remote');
  });

  it('gives the wheel a button for every thumb action', () => {
    expect([...LAYOUT_BUTTONS.wheel].sort()).toEqual(['A', 'B', 'MINUS', 'TRIGGER']);
  });
});
