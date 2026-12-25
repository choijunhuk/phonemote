import { BUTTON, type ButtonName, type ControllerView } from '@phonemote/protocol';
import { ActionPad } from './actionPad.js';
import type { HoldMode } from './sensors.js';
import type { ConnectionState } from './transport.js';

/**
 * Controller UI (ARCHITECTURE.md 7.2).
 *
 * Laid out for the canonical pose: the phone held in landscape with the screen
 * facing the player, so A sits under the right thumb and the small buttons
 * under the left.
 */

export interface JoinRequest {
  readonly roomCode: string;
  readonly name: string;
}

export interface ControllerUiOptions {
  /**
   * The LAN setup needs the phone to trust a local root CA, so its join screen
   * offers the file. The web build is served with a real certificate and must
   * not: there is nothing to install.
   */
  readonly offerRootCa: boolean;
}

/**
 * Shortest pulse a phone motor can actually deliver.
 *
 * Below this the motor never reaches speed, so the buzz arrives as silence and
 * a working controller feels like a broken one.
 */
const MIN_PULSE_MS = 25;

const HOLD_LABELS: ReadonlyArray<{ mode: HoldMode; label: string }> = [
  { mode: 'portrait', label: '세로로 들기' },
  { mode: 'landscape', label: '가로로 들기' },
  { mode: 'auto', label: '자동' },
];

const BUTTON_LAYOUT: ReadonlyArray<{
  name: ButtonName;
  label: string;
  className: string;
}> = [
  { name: 'MINUS', label: '−', className: 'small' },
  { name: 'HOME', label: 'HOME', className: 'small home' },
  { name: 'PLUS', label: '+', className: 'small' },
  // Called 트리거 everywhere the games mention it. Labelled "B trigger", after
  // the Wii Remote, it sat next to the real B button and read as a second B.
  { name: 'TRIGGER', label: '트리거', className: 'trigger' },
  { name: 'A', label: 'A', className: 'primary' },
  { name: 'B', label: 'B', className: 'secondary' },
];

const STATE_TEXT: Record<ConnectionState, string> = {
  idle: '대기 중',
  connecting: '연결 중…',
  joined: '연결됨',
  reconnecting: '재연결 중…',
  failed: '연결 실패',
};

export class ControllerUi {
  private readonly root: HTMLElement;
  private readonly statusEl = document.createElement('div');
  private readonly joinSection = document.createElement('form');
  private readonly padSection = document.createElement('section');
  private readonly debugSection = document.createElement('pre');
  /** The raw readout is for checking a phone, not for playing: folded away. */
  private readonly debugFold = document.createElement('details');
  private readonly roomInput = document.createElement('input');
  private readonly nameInput = document.createElement('input');
  private readonly holdControl = document.createElement('div');
  /** The gamepad, shown over everything when the game asks for it. */
  private readonly actionPad = new ActionPad();
  private actionShown = false;

  private buttons = 0;
  /**
   * Buttons pressed and released between two frames would vanish entirely if
   * only the level were sampled, and a dropped frame widens that window from
   * one sensor tick to however long the drop lasted.
   */
  private latched = 0;
  private joinHandler: ((request: JoinRequest) => void) | null = null;
  private prefilledRoom = '';
  private holdMode: HoldMode = 'portrait';
  private onHoldChange: ((mode: HoldMode) => void) | null = null;

  constructor(
    root: HTMLElement,
    private readonly options: ControllerUiOptions = { offerRootCa: true },
  ) {
    this.root = root;
    this.root.replaceChildren();
    this.statusEl.className = 'status';
    this.debugSection.className = 'debug';
    this.debugFold.className = 'debug-fold';
    const summary = document.createElement('summary');
    summary.textContent = '센서 값';
    this.debugFold.append(summary, this.debugSection);
    this.padSection.className = 'pad hidden';
    this.joinSection.className = 'join';
    this.holdControl.className = 'hold-holder hidden';
    this.root.append(
      this.statusEl,
      this.joinSection,
      this.padSection,
      this.holdControl,
      this.debugFold,
      this.actionPad.root,
    );
    this.buildPad();

    // Once, here. It used to be added on every showJoinForm(), so after a room
    // closed and the form came back, one tap on 컨트롤러 시작 ran the join
    // twice and the phone opened two connections to the next room.
    this.joinSection.addEventListener('submit', (event) => {
      event.preventDefault();
      const roomCode = this.roomInput.value.trim().toUpperCase();
      if (roomCode.length !== 4) {
        this.setStatus('failed', '룸 코드는 4자리입니다');
        return;
      }
      this.joinHandler?.({ roomCode, name: this.nameInput.value.trim() });
    });
  }

  /**
   * The mask to send: everything held right now, plus anything pressed since
   * the last frame even if it has already been let go.
   */
  takeButtonMask(): number {
    const mask = this.buttons | this.latched | this.actionPad.takeButtonMask();
    this.latched = 0;
    return mask;
  }

  /** The thumb stick and the one-handed flag; centred and unset on the classic pad. */
  get touch(): { stickX: number; stickY: number; wand: boolean } {
    const { x, y } = this.actionPad.stick;
    return { stickX: x, stickY: y, wand: this.actionShown && this.actionPad.wand };
  }

  /** Called on every button edge and stick movement while the action pad is up. */
  onPadInput(listener: () => void): void {
    this.actionPad.onInput = () => {
      if (this.actionShown) listener();
    };
  }

  tilted(beta: number, gamma: number): void {
    if (this.actionShown) this.actionPad.tilted(beta, gamma);
  }

  /** Nothing may stay pressed once the player cannot reach the pad. */
  releasePad(): void {
    this.buttons = 0;
    this.latched = 0;
    for (const button of this.padSection.querySelectorAll('.btn.down')) {
      button.classList.remove('down');
    }
    this.actionPad.release();
  }

  get padShown(): boolean {
    return this.actionShown;
  }

  /** What the game wants shown; null, or 'classic', is the ordinary pad. */
  setView(view: ControllerView | null): void {
    const action = view?.pad === 'action';
    if (view && action) this.actionPad.draw(view);
    if (action === this.actionShown) return;

    // A finger on the pad being hidden would otherwise never be seen to lift.
    this.releasePad();
    this.actionShown = action;
    this.actionPad.root.classList.toggle('hidden', !action);
    if (!action) screen.orientation?.unlock?.();
  }

  /**
   * The hold control stays reachable after joining: rotation lock is invisible
   * from in here, so the player has to be able to fix it while playing.
   */
  onHoldModeChange(listener: (mode: HoldMode) => void): void {
    this.onHoldChange = listener;
    listener(this.holdMode);
  }

  private buildHoldControl(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'hold';

    const caption = document.createElement('span');
    caption.className = 'hold-caption';
    caption.textContent = '잡는 방향';
    row.append(caption);

    for (const { mode, label } of HOLD_LABELS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'hold-option';
      button.textContent = label;
      button.dataset['mode'] = mode;
      button.classList.toggle('selected', mode === this.holdMode);

      button.addEventListener('click', () => {
        this.holdMode = mode;
        for (const other of row.querySelectorAll('.hold-option')) {
          other.classList.toggle('selected', other === button);
        }
        this.onHoldChange?.(mode);
      });
      row.append(button);
    }
    return row;
  }

  /** The room is gone; put the player back where they can pick another. */
  showJoinAgain(reason: string): void {
    this.setView(null);
    this.padSection.classList.add('hidden');
    this.holdControl.classList.add('hidden');
    this.joinSection.classList.remove('hidden');
    this.setStatus('failed', reason);
    if (this.joinHandler) this.showJoinForm(this.prefilledRoom, this.joinHandler);
  }

  showJoinForm(prefilledRoom: string, onJoin: (request: JoinRequest) => void): void {
    this.joinHandler = onJoin;
    this.prefilledRoom = prefilledRoom;
    this.joinSection.classList.remove('hidden');
    const title = document.createElement('h1');
    title.textContent = 'PhoneMote';

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = prefilledRoom
      ? 'PC 화면의 코드와 같은지 확인하고 시작하세요.'
      : 'PC 화면의 4자리 룸 코드를 입력하세요.';

    this.roomInput.className = 'room-code';
    this.roomInput.value = prefilledRoom;
    this.roomInput.placeholder = 'ABCD';
    this.roomInput.maxLength = 4;
    this.roomInput.autocapitalize = 'characters';
    this.roomInput.autocomplete = 'off';
    this.roomInput.spellcheck = false;
    this.roomInput.inputMode = 'text';

    this.nameInput.className = 'name';
    this.nameInput.placeholder = '이름 (선택)';
    this.nameInput.maxLength = 12;
    this.nameInput.autocomplete = 'off';

    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'start';
    submit.textContent = '컨트롤러 시작';

    this.joinSection.replaceChildren(
      title,
      hint,
      this.roomInput,
      this.nameInput,
      this.buildHoldControl(),
      submit,
    );

    if (this.options.offerRootCa) {
      // Kept on the join screen so a second phone can fix its own trust
      // without anyone going back to the PC (README).
      const caLink = document.createElement('a');
      caLink.className = 'ca-link';
      caLink.href = '/rootCA.crt';
      caLink.textContent = '인증서 경고가 뜬다면: 루트 CA 내려받기';
      this.joinSection.append(caLink);
    }
  }

  /**
   * `resumed` is said here, with the seat, because this is the line that
   * stays. It used to be set just before and overwritten by the seat number a
   * moment later, so a phone that came back never showed that it had.
   */
  showPad(color: string, playerId: number, resumed = false): void {
    // Every join starts classic; the game sends its view again after this.
    this.setView(null);
    this.joinSection.classList.add('hidden');
    this.padSection.classList.remove('hidden');
    this.holdControl.replaceChildren(this.buildHoldControl());
    this.holdControl.classList.remove('hidden');
    document.body.style.setProperty('--player', color);
    this.setStatus('joined', resumed ? `P${playerId} · 복귀` : `P${playerId}`);
  }

  private vibrateUntil = 0;

  setStatus(state: ConnectionState, detail?: string): void {
    this.statusEl.textContent = detail ? `${STATE_TEXT[state]} · ${detail}` : STATE_TEXT[state];
    this.statusEl.dataset['state'] = state;
    this.actionPad.setStatus(this.statusEl.textContent, state);
    if (state !== 'joined') this.releasePad();
  }

  setDebugText(text: string): void {
    this.debugSection.textContent = text;
  }

  /** For text a player must read, such as why this browser cannot be used. */
  showHelp(text: string): void {
    this.setDebugText(text);
    this.debugFold.open = true;
  }

  /**
   * Buzz the phone, in a vocabulary a hand can actually read.
   *
   * Two things get in the way of that. A pulse shorter than about 25 ms does
   * not survive the motor's spin-up, so it arrives as nothing at all — which is
   * indistinguishable from a controller that has stopped working. And
   * `navigator.vibrate` cancels whatever is already playing, so a small buzz
   * landing on top of a big one leaves the player feeling less rather than
   * more: a whiff arriving 20 ms after a point would erase the point.
   */
  vibrate(pattern: number[]): void {
    // Optional everywhere: if the phone will not buzz, the game plays on.
    if (!('vibrate' in navigator)) return;

    const clamped = pattern.map((ms, index) =>
      index % 2 === 0 ? Math.max(MIN_PULSE_MS, Math.round(ms)) : Math.round(ms),
    );
    const total = clamped.reduce((sum, ms) => sum + ms, 0);
    const now = performance.now();
    const remaining = this.vibrateUntil - now;
    // Interrupt only for something bigger than what is already playing.
    if (remaining > 0 && total <= remaining) return;

    this.vibrateUntil = now + total;
    navigator.vibrate(clamped);
  }

  private buildPad(): void {
    for (const { name, label, className } of BUTTON_LAYOUT) {
      const bit = BUTTON[name];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn ${className}`;
      button.textContent = label;
      button.dataset['button'] = name;

      const press = (event: PointerEvent): void => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        this.buttons |= bit;
        this.latched |= bit;
        button.classList.add('down');
      };
      const release = (event: PointerEvent): void => {
        event.preventDefault();
        this.buttons &= ~bit;
        button.classList.remove('down');
      };

      button.addEventListener('pointerdown', press);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('contextmenu', (event) => event.preventDefault());
      this.padSection.append(button);
    }
  }
}
