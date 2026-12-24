import { describe, expect, it } from 'vitest';
import { avatarOf, chooseAvatar, nextAvatar, seatAvatars } from '../avatars.js';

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

  it('moves a newcomer along when somebody here already chose their toy', () => {
    seatAvatars([21, 22]);
    expect(nextAvatar(21, 1, [21, 22])).toBe('pepper');
    seatAvatars([21, 22, 23]);
    expect(avatarOf(21)).toBe('pepper');
    expect(avatarOf(23)).not.toBe('pepper');
    expect(new Set([21, 22, 23].map(avatarOf)).size).toBe(3);
  });

  it('leaves whoever stayed as they were when a lower seat is taken again', () => {
    seatAvatars([31, 32]);
    chooseAvatar(31, 'rex');
    seatAvatars([32]);
    chooseAvatar(32, 'rex');
    seatAvatars([31, 32]);
    expect(avatarOf(32)).toBe('rex');
    expect(avatarOf(31)).not.toBe('rex');
  });

  it('gives a toy to whoever takes it on a select screen, and the other one the next', () => {
    seatAvatars([41, 42]);
    const wanted = avatarOf(42);
    chooseAvatar(41, wanted);
    expect(avatarOf(41)).toBe(wanted);
    expect(avatarOf(42)).not.toBe(wanted);
  });

  it('keeps ten people ten toys whatever they do', () => {
    const ids = Array.from({ length: 10 }, (_, i) => i + 51);
    seatAvatars(ids);
    for (let i = 0; i < 200; i += 1) {
      const id = ids[(i * 7) % 10]!;
      if (i % 3 === 0) chooseAvatar(id, avatarOf(ids[(i * 3 + 1) % 10]!));
      else nextAvatar(id, i % 2 ? 1 : -1, ids);
      seatAvatars(i % 5 === 0 ? ids.filter((other) => other !== id) : ids);
      seatAvatars(ids);
      expect(new Set(ids.map(avatarOf)).size).toBe(10);
    }
  });
});
