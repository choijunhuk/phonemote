import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REJOIN_GRACE_MS } from '@phonemote/protocol';
import type { GameClientHandlers, GameLink } from '../net/client.js';
import { GameSession, type ControllerView } from '../session.js';

const PLAYER = { id: 1, name: 'P1', color: '#fff' };
const ACTION: ControllerView = { pad: 'action', detail: '0%' };

function setup() {
  const sent: Array<[number, ControllerView]> = [];
  let handlers!: GameClientHandlers;
  const link: GameLink = {
    connect: () => undefined,
    ping: () => undefined,
    vibrate: () => undefined,
    view: (playerId, view) => sent.push([playerId, view]),
  };
  const session = new GameSession();
  session.start((given) => {
    handlers = given;
    return link;
  });
  handlers.onPlayerJoin(PLAYER);
  return { session, sent, handlers };
}

describe('GameSession.setView', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setInterval: () => 0 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends a view once, and null as classic', () => {
    const { session, sent } = setup();
    session.setView(1, ACTION);
    session.setView(1, { ...ACTION });
    session.setView(1, null);
    expect(sent).toEqual([
      [1, ACTION],
      [1, { pad: 'classic' }],
    ]);
  });

  it('resends the last view when the player rejoins', () => {
    const { session, sent, handlers } = setup();
    session.setView(1, ACTION);
    handlers.onPlayerLeave(1);
    handlers.onPlayerJoin(PLAYER);
    expect(sent).toEqual([
      [1, ACTION],
      [1, ACTION],
    ]);
  });

  it('forgets the view on eviction', () => {
    const { session, sent, handlers } = setup();
    session.setView(1, ACTION);
    handlers.onPlayerLeave(1);
    vi.advanceTimersByTime(REJOIN_GRACE_MS);
    handlers.onPlayerJoin(PLAYER);
    expect(sent).toHaveLength(1);
    session.setView(1, ACTION);
    expect(sent).toHaveLength(2);
  });
});
