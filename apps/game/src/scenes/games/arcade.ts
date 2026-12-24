import Phaser from 'phaser';
import { PLAYER_PALETTE, session, type ControllerView, type SessionPlayer } from '../../session.js';
import type { GameAction } from '../../input/types.js';
import { BaseGameScene } from './BaseGameScene.js';

/**
 * What the two three.js games share: a layer over Phaser's canvas, a fixed
 * 60 Hz step, everybody's buttons, and what each phone shows.
 *
 * Phaser stays in charge of the loop and of scene changes, so the lobby, HOME,
 * the end-to-end driver and the debug overlay work as in every other game. Only
 * the picture comes from somewhere else (ARCHITECTURE.md D66).
 */

type Button = Extract<GameAction, { kind: 'button_down' }>['button'];
type Up = Extract<GameAction, { kind: 'pose' }>['up'];

const TICK_S = 1 / 60;
/**
 * Ticks one frame may run, so the game keeps its speed down to eight frames a
 * second. Slower than that it slows down instead of freezing.
 */
const MAX_TICKS = 8;
/**
 * Ticks without a word before a phone counts as gone. It speaks at least ten
 * times a second, but a lost Wi-Fi link closes nothing: the server can take
 * half a minute to notice, with the buttons still down as they last were.
 */
const QUIET_TICKS = 30;
/** CPUs beyond the four player colours. */
const EXTRA_COLORS = ['#a55eea', '#c8d3e6'] as const;
const MUTE_KEY = 'phonemote.arcadeMuted';

export interface Pad {
  x: number;
  y: number;
  /** Held one-handed, like a remote. */
  wand: boolean;
  /** Which way is up in the phone's axes, once a pose has arrived. */
  up: Up | null;
  readonly held: Set<Button>;
  /** Pressed since the last tick, so a press shorter than one is not lost. */
  readonly pressed: Set<Button>;
  /** How hard the phone was swung since the last tick, 0..1. */
  swing: number | null;
  /** Ticks since the phone last said anything. */
  quiet: number;
}

export interface Seat {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  readonly present: boolean;
  readonly cpu: boolean;
}

export abstract class ArcadeScene extends BaseGameScene {
  private layer: HTMLDivElement | null = null;
  private readonly pads = new Map<number, Pad>();
  private behind = 0;
  private sinceDraw = 0;
  private lastTime: number | null = null;
  /** Seconds since the last frame, by the clock. */
  private elapsed = 0;
  /** Counts runs, so a load that finishes after the scene was left is ignored. */
  private run = 0;
  private loaded = false;
  private failed = false;
  private muted = false;
  /** Seconds of slow motion left, and how slow. */
  private slowFor = 0;
  private slowRate = 1;

  /** Load the 3D and build the first screen inside `layer`. */
  protected abstract boot(layer: HTMLElement): Promise<void>;
  /** One 60th of a second of the game. */
  protected abstract tick(): void;
  /** Draw. `alpha` is how far time is between the last tick and the next. */
  protected abstract draw(alpha: number, dt: number): void;
  /** What a phone shows right now. */
  protected abstract phoneView(player: SessionPlayer): ControllerView;
  protected abstract applyMute(muted: boolean): void;
  protected abstract dispose(): void;
  /** The roster changed: somebody joined, dropped out or came back. */
  protected onRoster(): void {}

  protected build(): void {
    this.run += 1;
    this.pads.clear();
    this.behind = 0;
    this.sinceDraw = 0;
    this.lastTime = null;
    this.slowFor = 0;
    this.loaded = false;
    this.failed = false;
    this.muted = readMuted();

    const layer = document.createElement('div');
    layer.className = 'arcade';
    document.body.append(layer);
    this.layer = layer;

    const draw = (): void => this.drawFrame();
    const hush = (): void => this.applyMute(this.muted || document.hidden);
    this.game.events.on(Phaser.Core.Events.POST_RENDER, draw);
    document.addEventListener('visibilitychange', hush);
    this.input.keyboard?.on('keydown-M', () => {
      this.muted = !this.muted;
      writeMuted(this.muted);
      hush();
    });
    this.onCleanup(() => {
      this.game.events.off(Phaser.Core.Events.POST_RENDER, draw);
      document.removeEventListener('visibilitychange', hush);
    });

    const run = this.run;
    this.boot(layer).then(
      () => {
        if (run !== this.run || !this.layer) return;
        // Presses made at the loading screen were not meant for the first one.
        this.pads.clear();
        this.loaded = true;
        hush();
        this.onCleanup(
          session.onPlayersChanged(() => {
            this.onRoster();
          }),
        );
      },
      (error: unknown) => {
        if (run !== this.run || !this.layer) return;
        this.failed = true;
        session.reportError(error);
        const note = document.createElement('p');
        note.className = 'arcade-error';
        note.textContent = '3D 화면을 켜지 못했다. 브라우저의 하드웨어 가속을 켜고 다시 해 보자. 곧 로비로 돌아간다.';
        layer.append(note);
      },
    );
  }

  /**
   * The step handed down is never longer than a thirtieth, and a sixtieth for
   * the first two seconds after the window gets the focus. That suits a game
   * that takes one step a frame. This one takes as many as have come due, and
   * by that measure it played in slow motion on anything below thirty frames.
   */
  override update(time: number, delta: number): void {
    this.elapsed = Math.min(0.25, Math.max(0, time - (this.lastTime ?? time)) / 1000);
    this.lastTime = time;
    super.update(time, delta);
  }

  protected step(): void {
    if (this.failed) this.returnToLobbyAfter(6);
    if (!this.loaded) return;

    const rate = this.slowFor > 0 ? this.slowRate : 1;
    this.slowFor = Math.max(0, this.slowFor - this.elapsed);
    this.behind = Math.min(this.behind + this.elapsed * rate, MAX_TICKS * TICK_S);
    // A hair of slack: sixty frames of 1/60 must be sixty ticks, not fifty-nine.
    while (this.behind >= TICK_S - 1e-6) {
      this.behind -= TICK_S;
      this.tick();
      for (const pad of this.pads.values()) {
        pad.pressed.clear();
        pad.swing = null;
        pad.quiet += 1;
        if (pad.quiet === QUIET_TICKS) {
          pad.x = 0;
          pad.y = 0;
          pad.up = null;
          pad.held.clear();
        }
      }
    }
    this.sinceDraw += this.elapsed * rate;
    for (const player of session.presentPlayers) session.setView(player.id, this.phoneView(player));
  }

  private drawFrame(): void {
    if (!this.loaded || !this.layer) return;
    this.draw(Math.min(1, Math.max(0, this.behind / TICK_S)), this.sinceDraw);
    this.sinceDraw = 0;
  }

  protected slowMotion(seconds: number, rate: number): void {
    this.slowFor = seconds;
    this.slowRate = rate;
  }

  protected pad(id: number): Pad {
    let pad = this.pads.get(id);
    if (!pad) {
      pad = { x: 0, y: 0, wand: false, up: null, held: new Set(), pressed: new Set(), swing: null, quiet: 0 };
      this.pads.set(id, pad);
    }
    return pad;
  }

  protected override onGameAction(action: GameAction): void {
    const pad = this.pad(action.playerId);
    pad.quiet = 0;
    switch (action.kind) {
      case 'stick':
        pad.x = action.x;
        pad.y = action.y;
        pad.wand = action.wand;
        break;
      case 'pose':
        pad.up = action.up;
        break;
      case 'button_down':
        pad.held.add(action.button);
        pad.pressed.add(action.button);
        break;
      case 'button_up':
        pad.held.delete(action.button);
        break;
      case 'swing':
        pad.swing = Math.max(pad.swing ?? 0, action.power);
        break;
      default:
        break;
    }
  }

  /** Is somebody at the controls: a person whose phone is here and still talking. */
  protected drives(seat: Seat): boolean {
    return !seat.cpu && seat.present && this.pad(seat.id).quiet < QUIET_TICKS;
  }

  /** A phone that dropped out is holding nothing. */
  protected letGo(id: number): void {
    this.pads.delete(id);
  }

  /** Names and colours for everybody in the game; a CPU takes a colour nobody has. */
  protected seatsOf(slots: ReadonlyArray<{ readonly id: number; readonly cpu: boolean }>): Seat[] {
    const players = new Map(session.players.map((player) => [player.id, player]));
    const taken = new Set([...players.values()].map((player) => player.color.toLowerCase()));
    const spare = [...PLAYER_PALETTE, ...EXTRA_COLORS].filter((color) => !taken.has(color.toLowerCase()));
    return slots.map((slot) => {
      const player = players.get(slot.id);
      if (player) return { id: slot.id, name: player.name, color: player.color, present: player.present, cpu: false };
      const color = slot.cpu ? (spare.shift() ?? '#c8d3e6') : '#c8d3e6';
      return { id: slot.id, name: slot.cpu ? 'CPU' : '나간 사람', color, present: slot.cpu, cpu: slot.cpu };
    });
  }

  protected buzz(id: number, pattern: number[]): void {
    if (id > 0) session.vibrate(id, pattern.map(Math.round));
  }

  protected override teardown(): void {
    this.run += 1;
    this.loaded = false;
    this.dispose();
    this.layer?.remove();
    this.layer = null;
    for (const player of session.players) session.setView(player.id, null);
  }
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Not remembered; the sound is off for now all the same.
  }
}
