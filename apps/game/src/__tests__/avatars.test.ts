import { describe, expect, it } from 'vitest';
import { avatarOf, chooseAvatar, nextAvatar } from '../avatars.js';

describe('who plays which toy', () => {
  it('gives ten players ten different toys to begin with', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(new Set(ids.map(avatarOf)).size).toBe(10);
  });

  it('remembers a choice', () => {
    chooseAvatar(3, 'rex');
    expect(avatarOf(3)).toBe('rex');
  });

  it('skips the toys other people are using', () => {
    chooseAvatar(1, 'bolt');
    chooseAvatar(2, 'mochi');
    expect(nextAvatar(1, 1, [1, 2])).toBe('pepper');
    expect(nextAvatar(1, -1, [1, 2])).toBe('bolt');
  });
});
