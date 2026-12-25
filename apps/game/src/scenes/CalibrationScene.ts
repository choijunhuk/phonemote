import Phaser from 'phaser';
import { session } from '../session.js';
import { el, setFlag, setText } from './games/brawl/hud.js';
import './calibration.css';

/**
 * Centres every connected controller before play (ARCHITECTURE.md 7.4).
 *
 * Tilt is measured against gravity, so "level" depends on how the player holds
 * the phone. Whatever pose they are in when they press A becomes zero.
 */

interface CalibrationData {
  readonly next: string;
  readonly mode?: string;
}

/**
 * Nobody waits here forever.
 *
 * One player who has put their phone down blocks the whole room, and a player
 * with no phone at all — the keyboard stand-ins are how this is played with
 * none in the room — had no way through this screen whatsoever. Freeze Frame
 * learned the same lesson and gave its grip prompt a timeout (D32's neighbour
 * in freezeState); this is that, here.
 */
const AUTO_START_SECONDS = 8;

/** A phone held like a remote, its top edge towards a screen with a target on it. */
const AIMING = `<svg class="cal-art" viewBox="0 0 300 130" aria-hidden="true" stroke="#24140f" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
  <rect x="170" y="8" width="122" height="78" rx="8" fill="#3fb6ff"/><path d="M231 86v18M205 106h52" fill="none"/>
  <circle cx="231" cy="47" r="22" fill="#fff4dc"/><circle cx="231" cy="47" r="9" fill="#ee3b24"/>
  <path d="M112 84L196 56" fill="none" stroke-dasharray="2 13"/>
  <g transform="rotate(68 70 96)"><rect x="50" y="48" width="38" height="78" rx="8" fill="#ffc61a"/><rect x="57" y="58" width="24" height="42" rx="2" fill="#fff4dc"/><circle cx="69" cy="112" r="5" fill="#45d06a"/></g>
</svg>`;

export class CalibrationScene extends Phaser.Scene {
  private next = 'pointer-test';
  private mode: string | undefined;
  private waited = 0;
  /** One transition per visit; the timeout and a button press can both fire. */
  private started = false;
  private box: HTMLDivElement | null = null;
  private people!: HTMLDivElement;
  private readyText!: HTMLDivElement;
  private shown = '';
  private readonly calibrated = new Set<number>();
  private cleanup: (() => void) | null = null;

  constructor() {
    super('calibration');
  }

  init(data: Partial<CalibrationData>): void {
    this.next = data.next ?? 'pointer-test';
    this.mode = data.mode;
    this.calibrated.clear();
    this.started = false;
    // Phaser reuses the instance, so a run-scoped counter left over from the
    // last visit would send the next one straight through.
    this.waited = 0;
    this.shown = '';
  }

  create(): void {
    session.configureInput({ tilt: {} });

    const box = el('cal', document.body);
    this.box = box;
    const sheet = el('cal-sheet', box);
    sheet.innerHTML = AIMING;
    el('cal-title', sheet, '화면 가운데를 겨누고 A');
    el('cal-how', sheet, '폰을 세로로 들고, 위쪽 끝이 화면을 향하게');
    this.people = el('cal-people', sheet);
    this.readyText = el('cal-ready', sheet);

    this.cleanup = session.onAction((action) => {
      if (action.kind !== 'button_down' || action.button !== 'A') return;
      session.requestCalibration(action.playerId);
      session.vibrate(action.playerId, [40]);
      this.calibrated.add(action.playerId);
      this.updateReady();

      // Everyone in: go. A single player can also start on their own.
      if (this.calibrated.size >= session.presentPlayers.length) this.go();
    });

    // A keyboard has no A button and no phone behind it, and the stand-ins are
    // how this is played with no phone in the room at all. Without this there
    // was no way off this screen for them.
    this.input.keyboard?.on('keydown-ENTER', () => this.go());
    this.input.keyboard?.on('keydown-SPACE', () => this.go());
    this.input.keyboard?.on('keydown-ESC', () => this.scene.start('lobby'));

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanup?.();
      this.cleanup = null;
      this.box?.remove();
      this.box = null;
    });

    this.updateReady();
  }

  override update(_time: number, delta: number): void {
    this.waited += Math.min(delta / 1000, 1 / 30);
    if (this.waited >= AUTO_START_SECONDS) this.go();
    this.updateReady();
  }

  /**
   * Into the game, carrying the mode the lobby chose.
   *
   * Without the mode, a match sent through calibration arrived at the scene as
   * whatever the default is — so the practice screen a player picked in the
   * lobby quietly became the real game, or the other way round.
   */
  private go(): void {
    if (this.started) return;
    this.started = true;
    this.time.delayedCall(250, () => this.scene.start(this.next, { mode: this.mode }));
  }

  private updateReady(): void {
    const total = session.presentPlayers.length;
    const left = Math.max(0, AUTO_START_SECONDS - this.waited);
    setText(
      this.readyText,
      total === 0
        ? `연결된 폰이 없다. Enter로 진행 (${left.toFixed(0)}초 뒤 자동)`
        : `${this.calibrated.size} / ${total} 준비됨 · ${left.toFixed(0)}초 뒤 자동 시작`,
    );
    const shown = session.presentPlayers.map(({ id, name, color }) => `${id}${name}${color}${this.calibrated.has(id)}`).join();
    if (shown === this.shown) return;
    this.shown = shown;
    this.people.replaceChildren();
    for (const { id, name, color } of session.presentPlayers) {
      const chip = el('cal-chip', this.people, name);
      chip.style.setProperty('--pc', color);
      setFlag(chip, 'data-ready', this.calibrated.has(id));
    }
  }
}
