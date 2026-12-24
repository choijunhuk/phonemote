import { FIGHTER_KEYS, type FighterKey } from './scenes/games/brawl/types.js';

/**
 * Which toy each player is, in every game.
 *
 * By seat until somebody chooses, in the lobby or on a select screen; after
 * that it stays theirs for as long as the page is open.
 */
const chosen = new Map<number, FighterKey>();

export function avatarOf(playerId: number): FighterKey {
  const at = (Math.max(1, Math.abs(playerId)) - 1) % FIGHTER_KEYS.length;
  return chosen.get(playerId) ?? FIGHTER_KEYS[at]!;
}

export function chooseAvatar(playerId: number, key: FighterKey): void {
  chosen.set(playerId, key);
}

/** The next toy along that nobody else in `others` is. */
export function nextAvatar(playerId: number, step: 1 | -1, others: readonly number[]): FighterKey {
  const taken = new Set(others.filter((id) => id !== playerId).map(avatarOf));
  const size = FIGHTER_KEYS.length;
  let at = FIGHTER_KEYS.indexOf(avatarOf(playerId));
  for (let i = 0; i < size; i++) {
    at = (at + step + size) % size;
    if (!taken.has(FIGHTER_KEYS[at]!)) break;
  }
  const key = FIGHTER_KEYS[at]!;
  chosen.set(playerId, key);
  return key;
}
