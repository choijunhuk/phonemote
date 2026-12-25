import { BUTTON, type ButtonName, type ControllerView } from '@phonemote/protocol';
import { LAYOUT_BUTTONS, padLayout, wheelFlipped, type PadButton, type PadLayout, type PadStyle } from './layout.js';
import { isTap, stickValue, STICK_RADIUS, type StickValue } from './stick.js';

/**
 * The gamepad a game can ask the phone to become. Two styles: a Switch-like
 * pad held in landscape, and a one-handed Wii-like wand held upright, or
 * sideways in both hands as a wheel when the view says so.
 *
 * Every finger is tracked by its own pointerId: the stick is held with one
 * thumb while the other hammers the buttons.
 */

const STYLE_KEY = 'phonemote.padStyle';
const CENTRED: StickValue = { x: 0, y: 0 };

const DEFAULT_LABELS = { A: 'A', B: 'B', TRIGGER: '트리거', MINUS: '−' } as const;

function loadStyle(): PadStyle {
  try {
    return localStorage.getItem(STYLE_KEY) === 'wii' ? 'wii' : 'switch';
  } catch {
    // Private mode or storage disabled: the default, for this visit.
    return 'switch';
  }
}

function saveStyle(style: PadStyle): void {
  try {
    localStorage.setItem(STYLE_KEY, style);
  } catch {
    // Not remembered; everything else still works.
  }
}

function element(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function capture(target: Element, pointerId: number): void {
  try {
    target.setPointerCapture(pointerId);
  } catch {
    // The pointer is already gone; its pointercancel will release it.
  }
}

interface StickTouch {
  readonly pointerId: number;
  readonly originX: number;
  readonly originY: number;
  readonly startedAt: number;
  travel: number;
}

export class ActionPad {
  readonly root = element('section', 'action hidden');
  private style: PadStyle = loadStyle();
  private hold: ControllerView['hold'] = undefined;
  private layout: PadLayout = padLayout(this.style, this.hold);

  private held = 0;
  /** Pressed since the last frame, so a quick tap is never lost between two. */
  private latched = 0;
  private stickTouch: StickTouch | null = null;
  private value: StickValue = CENTRED;
  private readonly fingers = new Map<PadButton, Set<number>>();
  private readonly homeFingers = new Set<number>();
  private flipped = false;
  private readonly buttons = new Map<PadButton, HTMLElement>();

  private readonly status = element('div', 'action-status');
  private readonly headline = element('div', 'action-headline');
  private readonly detail = element('div', 'action-detail');
  private readonly prompt = element('div', 'action-prompt hidden');
  private readonly surface = element('div', 'action-stick');
  private readonly base = element('div', 'stick-base hidden');
  private readonly knob = element('div', 'stick-knob');
  private readonly styleButtons = new Map<PadStyle, HTMLElement>();

  /** A button edge or a stick movement, worth a frame of its own. */
  onInput: () => void = () => undefined;

  constructor() {
    const header = element('header', 'action-bar');

    const toggle = element('div', 'action-styles');
    for (const [style, label] of [
      ['switch', '스위치'],
      ['wii', 'Wii'],
    ] as const) {
      const button = element('button', 'action-chip', label);
      button.addEventListener('click', () => this.setStyle(style));
      this.styleButtons.set(style, button);
      toggle.append(button);
    }

    const info = element('div', 'action-info');
    info.append(this.status, this.headline, this.detail);

    const fullscreen = element('button', 'action-chip action-full', '전체 화면');
    fullscreen.addEventListener('click', () => void this.enterFullscreen());

    const home = element('button', 'action-chip action-home', 'HOME');
    this.holdable(home, BUTTON.HOME, this.homeFingers);

    header.append(toggle, info, fullscreen, home);

    this.base.append(this.knob);
    this.surface.append(element('div', 'stick-hint'), this.base);
    this.bindStick();

    const cluster = element('div', 'action-buttons');
    const diamond = element('div', 'action-diamond');
    for (const name of LAYOUT_BUTTONS.switch) {
      const button = element('button', `pad-button pad-${name.toLowerCase()}`, DEFAULT_LABELS[name]);
      const fingers = new Set<number>();
      this.fingers.set(name, fingers);
      this.buttons.set(name, button);
      this.holdable(button, BUTTON[name], fingers);
      diamond.append(button);
    }
    cluster.append(diamond);

    const wheel = element('div', 'action-wheel');
    wheel.append(element('div', 'wheel-ring'), element('div', 'wheel-hint', '↺ 돌려서 조종 ↻'));
    info.append(wheel);

    this.root.append(header, this.prompt, this.surface, cluster);
    this.root.addEventListener('contextmenu', (event) => event.preventDefault());
    this.applyLayout();
  }

  get stick(): StickValue {
    return this.value;
  }

  get wand(): boolean {
    return this.style === 'wii';
  }

  takeButtonMask(): number {
    const mask = this.held | this.latched;
    this.latched = 0;
    return mask;
  }

  draw(view: ControllerView): void {
    this.hold = view.hold;
    this.refreshLayout();
    for (const [name, button] of this.buttons) {
      const label = view.labels?.[name satisfies ButtonName] ?? DEFAULT_LABELS[name];
      button.textContent = label;
      // A blank label says the button does nothing here.
      button.classList.toggle('blank', label.trim() === '');
    }
    this.headline.textContent = view.headline ?? '';
    this.detail.textContent = view.detail ?? '';
    // A number to glance at, or a sentence to read.
    this.detail.toggleAttribute('data-long', (view.detail ?? '').length > 6);
    this.prompt.textContent = view.prompt ?? '';
    this.prompt.classList.toggle('hidden', !view.prompt);
    this.root.style.setProperty('--accent', view.accent ?? 'var(--player)');
  }

  /** The phone's raw orientation, so a wheel can be drawn the right way up. */
  tilted(beta: number, gamma: number): void {
    if (this.layout !== 'wheel') return;
    const flipped = wheelFlipped(beta, gamma, this.flipped);
    if (flipped === this.flipped) return;
    this.flipped = flipped;
    this.release();
    this.root.toggleAttribute('data-flipped', flipped);
  }

  setStatus(text: string, state: string): void {
    this.status.textContent = text;
    this.status.dataset['state'] = state;
  }

  /** Let go of everything: nothing may stay stuck once the player cannot see it. */
  release(): void {
    this.held = 0;
    this.latched = 0;
    this.homeFingers.clear();
    for (const fingers of this.fingers.values()) fingers.clear();
    for (const node of this.root.querySelectorAll('.down')) node.classList.remove('down');
    this.endStick();
    this.onInput();
  }

  private setStyle(style: PadStyle): void {
    if (style === this.style) return;
    this.release();
    this.style = style;
    saveStyle(style);
    this.refreshLayout();
    this.applyLayout();
  }

  /** A change of layout moves the buttons from under the fingers, so let go first. */
  private refreshLayout(): void {
    const next = padLayout(this.style, this.hold);
    if (next === this.layout) return;
    this.release();
    this.layout = next;
    this.applyLayout();
    if (next === 'remote') screen.orientation?.unlock?.();
  }

  private applyLayout(): void {
    this.root.dataset['layout'] = this.layout;
    for (const [style, button] of this.styleButtons) {
      button.classList.toggle('selected', style === this.style);
    }
    for (const [name, button] of this.buttons) {
      button.classList.toggle('hidden', !LAYOUT_BUTTONS[this.layout].includes(name));
    }
  }

  private async enterFullscreen(): Promise<void> {
    try {
      await document.documentElement.requestFullscreen();
      // Turning a wheel must not turn the page with it; a remote is held upright.
      if (this.layout === 'remote') return;
      // lock() is missing from TypeScript's DOM types; Android Chrome has it.
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (orientation: 'landscape') => Promise<void>;
      };
      await orientation.lock?.('landscape');
    } catch {
      // Unsupported or refused: the pad works as it is.
    }
  }

  private holdable(button: HTMLElement, bit: number, fingers: Set<number>): void {
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      capture(button, event.pointerId);
      fingers.add(event.pointerId);
      this.held |= bit;
      this.latched |= bit;
      button.classList.add('down');
      this.onInput();
    });
    const up = (event: PointerEvent): void => {
      // lostpointercapture follows pointerup, so a finger is only counted once.
      if (!fingers.delete(event.pointerId) || fingers.size > 0) return;
      this.held &= ~bit;
      button.classList.remove('down');
      this.onInput();
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      button.addEventListener(type, up);
    }
  }

  private bindStick(): void {
    this.surface.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (this.stickTouch) return;
      capture(this.surface, event.pointerId);
      this.stickTouch = {
        pointerId: event.pointerId,
        originX: event.clientX,
        originY: event.clientY,
        startedAt: event.timeStamp,
        travel: 0,
      };
      // The stick is wherever the thumb landed.
      const box = this.surface.getBoundingClientRect();
      this.base.style.left = `${event.clientX - box.left}px`;
      this.base.style.top = `${event.clientY - box.top}px`;
      this.base.classList.remove('hidden');
    });

    this.surface.addEventListener('pointermove', (event) => {
      const touch = this.stickTouch;
      if (!touch || touch.pointerId !== event.pointerId) return;
      const dx = event.clientX - touch.originX;
      const dy = event.clientY - touch.originY;
      const distance = Math.hypot(dx, dy);
      touch.travel = Math.max(touch.travel, distance);
      const shown = distance > STICK_RADIUS ? STICK_RADIUS / distance : 1;
      this.knob.style.transform = `translate(${dx * shown}px, ${dy * shown}px)`;
      this.moveStick(stickValue(dx, dy));
    });

    const end = (event: PointerEvent): void => {
      const touch = this.stickTouch;
      if (!touch || touch.pointerId !== event.pointerId) return;
      // One-handed, the same surface is also the B button: a tap, not a drag.
      // A cancelled touch is not a tap.
      if (
        event.type === 'pointerup' &&
        this.wand &&
        isTap(event.timeStamp - touch.startedAt, touch.travel)
      ) {
        this.latched |= BUTTON.B;
        this.surface.classList.remove('tapped');
        void this.surface.offsetWidth; // restart the flash
        this.surface.classList.add('tapped');
        this.onInput();
      }
      this.endStick();
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.surface.addEventListener(type, end);
    }
  }

  private endStick(): void {
    this.stickTouch = null;
    this.base.classList.add('hidden');
    this.knob.style.transform = '';
    this.moveStick(CENTRED);
  }

  private moveStick(next: StickValue): void {
    if (next.x === this.value.x && next.y === this.value.y) return;
    this.value = next;
    this.onInput();
  }
}
