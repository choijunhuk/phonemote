import Phaser from 'phaser';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { BaseGameScene } from './BaseGameScene.js';

/**
 * A three.js picture over Phaser's canvas.
 *
 * Phaser stays in charge of the loop and of scene changes, so the lobby, HOME,
 * the end-to-end driver and the debug overlay work as in every other game. Only
 * the picture comes from somewhere else (ARCHITECTURE.md D66).
 */

const MUTE_KEY = 'phonemote.arcadeMuted';
/** The longest step a game that takes one at a time is handed, seconds. */
const STEP_S = 1 / 30;

export abstract class LayerScene extends BaseGameScene {
  private layer: HTMLDivElement | null = null;
  private waiting: HTMLDivElement | null = null;
  private lastTime: number | null = null;
  /** Seconds since the last frame, by the clock. */
  private elapsed = 0;
  /** Counts runs, so a load that finishes after the scene was left is ignored. */
  private run = 0;
  private loaded = false;
  private failed = false;
  private muted = false;

  /** Load the 3D and build the first screen inside `layer`. */
  protected abstract boot(layer: HTMLElement): Promise<void>;
  /** One frame of the game: `elapsed` seconds have gone by. */
  protected abstract advance(elapsed: number): void;
  protected abstract drawLayer(): void;
  /** What a phone shows right now; null leaves the phone as it is. */
  protected abstract phoneView(player: SessionPlayer): ControllerView | null;
  protected abstract applyMute(muted: boolean): void;
  protected abstract dispose(): void;
  /** The roster changed: somebody joined, dropped out or came back. */
  protected onRoster(): void {}
  protected onLoaded(): void {}

  /** Loaded, and on. What the browser tests wait for. */
  get playing(): boolean {
    return this.loaded && this.layer !== null;
  }

  protected build(): void {
    this.run += 1;
    this.lastTime = null;
    this.loaded = false;
    this.failed = false;
    this.waiting = null;
    this.muted = readMuted();

    const layer = document.createElement('div');
    layer.className = 'arcade';
    document.body.append(layer);
    this.layer = layer;

    const draw = (): void => {
      if (this.loaded && this.layer) this.drawLayer();
    };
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
        this.loaded = true;
        this.onLoaded();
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
        note.textContent = '3D 화면을 불러오지 못했다. 인터넷 연결과 브라우저의 하드웨어 가속을 확인하고 다시 해 보자. 곧 로비로 돌아간다.';
        layer.append(note);
      },
    );
  }

  /**
   * The step handed down is never longer than a thirtieth, and a sixtieth for
   * the first two seconds after the window gets the focus. That suits a game
   * that takes one step a frame. These take as many as have come due, and by
   * that measure they played in slow motion on anything below thirty frames.
   */
  override update(time: number, delta: number): void {
    this.elapsed = Math.min(0.25, Math.max(0, time - (this.lastTime ?? time)) / 1000);
    this.lastTime = time;
    super.update(time, delta);
  }

  protected step(): void {
    if (this.failed) this.returnToLobbyAfter(6);
    if (!this.loaded) return;
    this.advance(this.elapsed);
    for (const player of session.presentPlayers) {
      const view = this.phoneView(player);
      if (view) session.setView(player.id, view);
    }
  }

  /** Phaser's own text would be under the layer. */
  protected override showWaiting(message: string | null): void {
    if (!this.layer) return;
    if (!this.waiting) {
      if (message === null) return;
      this.waiting = document.createElement('div');
      this.waiting.className = 'arcade-waiting';
      this.layer.append(this.waiting);
    }
    this.waiting.hidden = message === null;
    if (message !== null && this.waiting.textContent !== message) this.waiting.textContent = message;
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

/** For a game whose rules take seconds rather than ticks. */
export abstract class ToyScene extends LayerScene {
  private sinceDraw = 0;

  /** `dt` seconds of the game, never more than a thirtieth. */
  protected abstract play(dt: number): void;
  /** Draw; `dt` is the seconds since the last picture. */
  protected abstract draw(dt: number): void;

  protected advance(elapsed: number): void {
    this.sinceDraw += elapsed;
    const parts = Math.max(1, Math.ceil(elapsed / STEP_S - 1e-6));
    for (let i = 0; i < parts; i++) this.play(elapsed / parts);
  }

  protected drawLayer(): void {
    this.draw(this.sinceDraw);
    this.sinceDraw = 0;
  }
}

export function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Not remembered; the sound is off for now all the same.
  }
}
