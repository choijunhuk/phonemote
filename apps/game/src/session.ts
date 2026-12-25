import {
  PLAYER_COLORS,
  REJOIN_GRACE_MS,
  type ControllerView,
  type SensorFrame,
} from '@phonemote/protocol';
import {
  GameClient,
  type GameClientHandlers,
  type GameLink,
  type PlayerInfo,
  type RoomInfo,
} from './net/client.js';
import { LatencyTracker, StreamQuality, type LatencyStats } from './net/latency.js';
import { InputMapper, type InputMapperConfig } from './input/InputMapper.js';
import type { CanonicalSensorFrame, GameAction } from './input/types.js';

/**
 * The seam between the network and the game.
 *
 * Scenes talk to this and receive GameActions; they never touch a SensorFrame
 * (ARCHITECTURE.md P4). Everything upstream — sockets, decoding, normalising —
 * stops here.
 */

/** Scenes may not import the protocol package (P4), so these pass through here. */
export type { ControllerView };
export const PLAYER_PALETTE: readonly string[] = PLAYER_COLORS;

const PING_INTERVAL_MS = 1000;

export interface SwingRecord {
  readonly strength: number;
  readonly direction8: string;
  /** PC clock, so "how long ago" can be shown without touching phone time. */
  readonly at: number;
}

export interface PlayerDebugInfo {
  readonly raw: SensorFrame | null;
  readonly canonical: CanonicalSensorFrame | null;
  readonly fused: CanonicalSensorFrame | null;
  readonly latency: LatencyStats;
  readonly hz: number;
  readonly lossPercent: number;
  readonly arrivalGaps: { p95: number; max: number };
  /** Counted so the player can compare swings felt against swings detected. */
  readonly swingCount: number;
  readonly lastSwing: SwingRecord | null;
  readonly tilt: { x: number; y: number } | null;
  /**
   * Milliseconds since the phone's sensor values last changed. The phone sends
   * its cached reading 60 times a second whether or not the sensors are still
   * firing, so a healthy stream says nothing about a stalled sensor. This does.
   */
  readonly sensorStaleMs: number;
  /** Strongest |a| seen in the last two seconds, for reading swing strength. */
  readonly accelPeak: number;
}

type ActionListener = (action: GameAction) => void;

export interface SessionError {
  readonly message: string;
  readonly at: number;
}
/**
 * A player the session knows about, and whether their phone is answering.
 *
 * A phone that drops out used to be deleted from the roster at once, so every
 * scene saw an empty list and rebuilt its state from scratch: a two-second wifi
 * hiccup cost the player their score, their lives and their calibration. A
 * bowling game is ten frames long and a golf round is nine holes, so that
 * window is open for minutes at a time (ARCHITECTURE.md D48).
 */
export interface SessionPlayer extends PlayerInfo {
  readonly present: boolean;
}

type PlayersListener = (players: readonly SessionPlayer[]) => void;

export class GameSession {
  private readonly actionListeners = new Set<ActionListener>();
  private readonly playersListeners = new Set<PlayersListener>();
  private readonly playerMap = new Map<number, SessionPlayer>();
  /** Absent players are dropped only once the rejoin window closes. */
  private readonly evictions = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly latency = new Map<number, LatencyTracker>();
  private readonly quality = new Map<number, StreamQuality>();
  private readonly rawFrames = new Map<number, SensorFrame>();
  /** The last view sent to each phone, serialised, so repeats cost nothing. */
  private readonly views = new Map<number, string>();
  private readonly swingCounts = new Map<number, number>();
  private readonly lastSwings = new Map<number, SwingRecord>();
  private readonly lastTilt = new Map<number, { x: number; y: number }>();
  private readonly sensorChangedAt = new Map<number, number>();
  private readonly stalledSince = new Map<number, number>();
  private readonly accelHistory = new Map<number, Array<{ at: number; magnitude: number }>>();
  /** Keyboard stand-ins and replayed traces: players with no phone behind them. */
  private readonly localPlayers = new Set<number>();
  /** Set while a local seat is being claimed, so the join it causes is marked local. */
  private claimingLocal = false;

  /**
   * One mapper for the life of the session. Rebuilding it per scene threw away
   * the calibration the previous scene had just taken.
   */
  private readonly mapper = new InputMapper();
  private link: GameLink | null = null;
  private pingId = 0;

  room: RoomInfo | null = null;
  connected = false;
  /** Whatever a scene is doing right now, for the debug overlay. */
  status = '';
  lastError: SessionError | null = null;
  /** Newest first. Scenes append; the overlay prints. */
  readonly events: string[] = [];

  /** Everyone the session knows about, including phones that just dropped. */
  get players(): readonly SessionPlayer[] {
    return [...this.playerMap.values()].sort((a, b) => a.id - b.id);
  }

  /**
   * Only the phones currently answering.
   *
   * A game that needs two players should pause on this while keeping its seats
   * and scores keyed off `players`, which is the difference between "waiting
   * for P2" and "P2 never existed".
   */
  get presentPlayers(): readonly SessionPlayer[] {
    return this.players.filter((player) => player.present);
  }

  /**
   * Connect to the phones. The relay socket by default; the web build hands in
   * the page-as-host link instead (main.ts, D60).
   */
  start(
    createLink: (handlers: GameClientHandlers) => GameLink = (handlers) => new GameClient(handlers),
  ): void {
    if (this.link) return;

    this.link = createLink({
      onRoom: (room) => {
        this.room = room;
        this.connected = true;
        this.emitPlayers();
      },
      onPlayerJoin: (player) => this.registerPlayer(player),
      onPlayerLeave: (playerId) => this.markAbsent(playerId),
      onFrame: (frame) => this.handleFrame(frame),
      onPong: (playerId, id) => {
        this.latency.get(playerId)?.recordPong(id, performance.now());
      },
      onDisconnect: () => {
        this.connected = false;
        this.room = null;
        // Not cleared: the socket dropping says nothing about whether those
        // phones are coming back, and wiping the roster wipes every game's
        // scores with it.
        for (const playerId of this.playerMap.keys()) this.markAbsent(playerId);
      },
    });

    this.link.connect();

    window.setInterval(() => {
      for (const player of this.playerMap.keys()) {
        const id = this.pingId++;
        this.latency.get(player)?.recordSent(id, performance.now());
        this.link?.ping(player, id);
      }
    }, PING_INTERVAL_MS);
  }

  private registerPlayer(player: PlayerInfo): void {
    if (this.claimingLocal) this.localPlayers.add(player.id);
    const eviction = this.evictions.get(player.id);
    if (eviction !== undefined) {
      clearTimeout(eviction);
      this.evictions.delete(player.id);
    }
    this.playerMap.set(player.id, { ...player, present: true });
    this.latency.set(player.id, new LatencyTracker());
    this.quality.set(player.id, new StreamQuality());
    // A phone that rejoins has forgotten what it was showing.
    const view = this.views.get(player.id);
    if (view !== undefined) this.link?.view(player.id, JSON.parse(view) as ControllerView);
    this.emitPlayers();
  }

  /** Mark a phone as gone, and only really drop it once it stays gone. */
  private markAbsent(playerId: number): void {
    const player = this.playerMap.get(playerId);
    if (!player || !player.present) return;

    this.playerMap.set(playerId, { ...player, present: false });
    this.log(`연결 끊김 P${playerId} (${REJOIN_GRACE_MS / 1000}초 대기)`);
    this.evictions.set(
      playerId,
      setTimeout(() => this.evict(playerId), REJOIN_GRACE_MS),
    );
    this.emitPlayers();
  }

  private evict(playerId: number): void {
    this.evictions.delete(playerId);
    if (this.playerMap.get(playerId)?.present === true) return;

    this.playerMap.delete(playerId);
    this.latency.delete(playerId);
    this.quality.delete(playerId);
    this.rawFrames.delete(playerId);
    this.views.delete(playerId);
    this.swingCounts.delete(playerId);
    this.lastSwings.delete(playerId);
    this.lastTilt.delete(playerId);
    this.sensorChangedAt.delete(playerId);
    this.stalledSince.delete(playerId);
    this.accelHistory.delete(playerId);
    this.mapper.removePlayer(playerId);
    this.log(`퇴장 P${playerId}`);
    this.emitPlayers();
  }

  /**
   * Development entry points: a keyboard stand-in and a recorded trace both
   * push frames through the very same pipeline the network uses, so what they
   * exercise is the real thing rather than a parallel implementation.
   */
  addLocalPlayer(player: PlayerInfo): void {
    this.localPlayers.add(player.id);
    this.registerPlayer(player);
  }

  /**
   * A seat for a player driven from this machine.
   *
   * When the room lives in this page (the web build), the seat comes from the
   * room itself, so a keyboard player and a phone can never share a number.
   * When it lives in the relay, which cannot be asked, `fallback` is used: its
   * id is kept far from the 1-4 the relay hands out. Null when the room is full.
   */
  claimLocalPlayer(name: string, fallback: PlayerInfo): PlayerInfo | null {
    const claim = this.link?.claimLocalSeat?.bind(this.link);
    if (!claim) {
      this.addLocalPlayer(fallback);
      return fallback;
    }
    this.claimingLocal = true;
    try {
      return claim(name);
    } finally {
      this.claimingLocal = false;
    }
  }

  /**
   * Whether this player is driven from this machine rather than by a phone.
   *
   * The lobby needs it: the keyboard already moves the menu focus directly, so
   * the pointer a keyboard stand-in synthesizes would only fight it.
   */
  isLocal(playerId: number): boolean {
    return this.localPlayers.has(playerId);
  }

  injectFrame(frame: SensorFrame): void {
    this.handleFrame(frame);
  }

  /** Each scene declares the input modes it wants. */
  configureInput(config: InputMapperConfig): void {
    this.mapper.setConfig(config);
  }

  requestCalibration(playerId: number): void {
    this.mapper.requestCalibration(playerId);
  }

  vibrate(playerId: number, pattern: number[]): void {
    this.link?.vibrate(playerId, pattern);
  }

  /**
   * What this player's phone should show; null puts the classic pad back.
   * Safe to call every tick: an unchanged view is not sent again.
   */
  setView(playerId: number, view: ControllerView | null): void {
    const next: ControllerView = view ?? { pad: 'classic' };
    const serialised = JSON.stringify(next);
    if (this.views.get(playerId) === serialised) return;
    this.views.set(playerId, serialised);
    this.link?.view(playerId, next);
  }

  onAction(listener: ActionListener): () => void {
    this.actionListeners.add(listener);
    return () => this.actionListeners.delete(listener);
  }

  onPlayersChanged(listener: PlayersListener): () => void {
    this.playersListeners.add(listener);
    listener(this.players);
    return () => this.playersListeners.delete(listener);
  }

  debugInfo(playerId: number): PlayerDebugInfo {
    const quality = this.quality.get(playerId);
    return {
      raw: this.rawFrames.get(playerId) ?? null,
      canonical: this.mapper.lastCanonical(playerId),
      fused: this.mapper.lastFused(playerId),
      latency:
        this.latency.get(playerId)?.stats() ??
        ({ samples: 0, medianMs: Number.NaN, p95Ms: Number.NaN, reportable: false } as LatencyStats),
      hz: quality?.hz ?? 0,
      lossPercent: quality?.lossPercent ?? 0,
      arrivalGaps: quality?.arrivalGaps ?? { p95: 0, max: 0 },
      swingCount: this.swingCounts.get(playerId) ?? 0,
      lastSwing: this.lastSwings.get(playerId) ?? null,
      tilt: this.lastTilt.get(playerId) ?? null,
      sensorStaleMs: performance.now() - (this.sensorChangedAt.get(playerId) ?? performance.now()),
      accelPeak: (this.accelHistory.get(playerId) ?? []).reduce(
        (peak, sample) => Math.max(peak, sample.magnitude),
        0,
      ),
    };
  }

  private handleFrame(frame: SensorFrame): void {
    const now = performance.now();
    const previous = this.rawFrames.get(frame.playerId);
    // motionSeq is the phone's own event counter, so this is a fact rather than
    // the guess that comparing values for equality used to make.
    if (!previous || previous.motionSeq !== frame.motionSeq) {
      this.sensorChangedAt.set(frame.playerId, now);
      this.stalledSince.delete(frame.playerId);
    } else if (!this.stalledSince.has(frame.playerId)) {
      this.stalledSince.set(frame.playerId, now);
    }

    const magnitude = Math.hypot(
      frame.acceleration.x,
      frame.acceleration.y,
      frame.acceleration.z,
    );
    const history = this.accelHistory.get(frame.playerId) ?? [];
    history.push({ at: now, magnitude });
    while (history.length > 0 && now - (history[0]?.at ?? now) > 2000) history.shift();
    this.accelHistory.set(frame.playerId, history);

    this.rawFrames.set(frame.playerId, frame);
    this.quality.get(frame.playerId)?.record(frame.seq, frame.timestamp, now);

    for (const action of this.mapper.update(frame)) {
      if (action.kind === 'swing') {
        this.swingCounts.set(action.playerId, (this.swingCounts.get(action.playerId) ?? 0) + 1);
        this.lastSwings.set(action.playerId, {
          strength: action.strength,
          direction8: action.direction8,
          at: performance.now(),
        });
      }
      if (action.kind === 'tilt') this.lastTilt.set(action.playerId, { x: action.x, y: action.y });
      for (const listener of this.actionListeners) {
        // A scene that throws here would otherwise take down the socket
        // handler, and every later frame with it: the stream would still read
        // 60 Hz and 0% loss while nothing on screen ever moved again.
        try {
          listener(action);
        } catch (error) {
          this.reportError(error);
        }
      }
    }
  }

  log(message: string): void {
    this.events.unshift(message);
    if (this.events.length > 6) this.events.pop();
  }

  reportError(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.lastError = { message, at: performance.now() };
    console.error('[session]', error);
  }

  private emitPlayers(): void {
    const snapshot = this.players;
    for (const listener of this.playersListeners) listener(snapshot);
  }
}

/** One session per page; scenes import this rather than passing it around. */
export const session = new GameSession();
