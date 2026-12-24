import { describe, expect, it } from 'vitest';
import type { ControllerView } from '@phonemote/protocol';
import { LAYOUT_BUTTONS, padLayout } from '../layout.js';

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
