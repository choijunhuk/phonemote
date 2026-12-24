import { FIGHTER_KEYS, type FighterKey } from './scenes/games/brawl/types.js';

/**
 * Which toy each player is, in every game.
 *
 * By seat until somebody chooses, in the lobby or on a select screen; after
 * that it stays theirs for as long as the page is open. No two people in the
 * room are ever the same toy.
 */
const chosen = new Map<number, FighterKey>();
/** Who is in the room, longest first. */
let room: readonly number[] = [];

export function avatarOf(playerId: number): FighterKey {
  const at = (Math.max(1, Math.abs(playerId)) - 1) % FIGHTER_KEYS.length;
  return chosen.get(playerId) ?? FIGHTER_KEYS[at]!;
}

export function chooseAvatar(playerId: number, key: FighterKey): void {
  chosen.set(playerId, key);
  for (const id of room) if (id !== playerId && avatarOf(id) === key) nextAvatar(id, 1, room);
}

/**
 * The room changed. Somebody new may be, by seat or from an earlier visit, the
 * toy that somebody here chose; then the one who came last takes the next free one.
 */
export function seatAvatars(playerIds: readonly number[]): void {
  room = [...room.filter((id) => playerIds.includes(id)), ...playerIds.filter((id) => !room.includes(id))];
  room.forEach((id, i) => {
    if (room.slice(0, i).some((other) => avatarOf(other) === avatarOf(id))) nextAvatar(id, 1, room);
  });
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
