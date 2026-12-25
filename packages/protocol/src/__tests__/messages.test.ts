import { describe, expect, it } from 'vitest';
import { isViewMessage, parseMessage } from '../messages.js';

const check = (message: unknown): boolean => {
  const parsed = parseMessage(JSON.stringify(message));
  return parsed !== null && isViewMessage(parsed);
};
const view = (value: unknown): unknown => ({ type: 'view', playerId: 1, view: value });

describe('isViewMessage', () => {
  it('accepts a bare and a full view', () => {
    expect(check(view({ pad: 'classic' }))).toBe(true);
    expect(
      check(
        view({
          pad: 'action',
          labels: { A: '공격', TRIGGER: '스매시' },
          headline: '볼트',
          detail: '42%',
          accent: '#ff4757',
          prompt: '휘둘러!',
        }),
      ),
    ).toBe(true);
  });

  it('accepts a hold, and lets an unknown one through to be ignored', () => {
    expect(check(view({ pad: 'action', hold: 'wheel' }))).toBe(true);
    expect(check(view({ pad: 'action', hold: 'remote' }))).toBe(true);
    // A newer game must not blank an older phone over a way of holding it.
    expect(check(view({ pad: 'action', hold: 'sideways' }))).toBe(true);
  });

  it('rejects wrong shapes', () => {
    expect(check({ type: 'view', view: { pad: 'action' } })).toBe(false);
    expect(check(view(null))).toBe(false);
    expect(check(view({ pad: 'wii' }))).toBe(false);
    expect(check(view({ pad: 'action', detail: 42 }))).toBe(false);
    expect(check(view({ pad: 'action', labels: 'A' }))).toBe(false);
    expect(check(view({ pad: 'action', labels: { A: 1 } }))).toBe(false);
    expect(check(view({ pad: 'action', labels: { TURBO: 'x' } }))).toBe(false);
  });
});
