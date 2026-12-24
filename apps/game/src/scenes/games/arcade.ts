import { PLAYER_PALETTE, session, type ControllerView, type SessionPlayer } from '../../session.js';
import type { GameAction } from '../../input/types.js';
import { LayerScene } from './layer.js';

/**
 * What the games played with a stick and buttons share: a fixed 60 Hz step and
 * everybody's buttons. The picture's layer comes from layer.ts.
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

export abstract class ArcadeScene extends LayerScene {
  private readonly pads = new Map<number, Pad>();
  private behind = 0;
  /** Seconds to the lobby, if the last tick asked for that; 0 if not. */
  private leaving = 0;
  private sinceDraw = 0;
  /** Seconds of slow motion left, and how slow. */
  private slowFor = 0;
  private slowRate = 1;

  /** One 60th of a second of the game. */
  protected abstract tick(): void;
  /** Draw. `alpha` is how far time is between the last tick and the next. */
  protected abstract draw(alpha: number, dt: number): void;
  protected abstract override phoneView(player: SessionPlayer): ControllerView;

  protected override build(): void {
    this.pads.clear();
    this.behind = 0;
    this.leaving = 0;
    this.sinceDraw = 0;
    this.slowFor = 0;
    super.build();
  }

  /** Presses made at the loading screen were not meant for the first one. */
  protected override onLoaded(): void {
    this.pads.clear();
  }

  protected override returnToLobbyAfter(seconds: number): void {
    this.leaving = seconds;
    super.returnToLobbyAfter(seconds);
  }

  protected advance(elapsed: number): void {
    const rate = this.slowFor > 0 ? this.slowRate : 1;
    this.slowFor = Math.max(0, this.slowFor - elapsed);
    this.behind = Math.min(this.behind + elapsed * rate, MAX_TICKS * TICK_S);
    // A hair of slack: sixty frames of 1/60 must be sixty ticks, not fifty-nine.
    while (this.behind >= TICK_S - 1e-6) {
      this.behind -= TICK_S;
      this.leaving = 0;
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
    this.sinceDraw += elapsed * rate;
    // Above sixty frames a second some frames have no tick in them, and a frame
    // that does not ask to leave calls the countdown off. They ask for the last one.
    if (this.leaving > 0) super.returnToLobbyAfter(this.leaving);
  }

  protected drawLayer(): void {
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
    const spare = PLAYER_PALETTE.filter((color) => !taken.has(color.toLowerCase()));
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
}
