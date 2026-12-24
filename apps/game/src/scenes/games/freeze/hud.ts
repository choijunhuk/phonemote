import './freeze.css';
import { el, setFlag, setHidden, setText } from '../brawl/hud.js';
import type { TableHud } from '../table/hud.js';

/** Stickers only this game has: the clock, a gauge per player and the camera. */

export interface Gauge {
  readonly id: number;
  readonly color: string;
  readonly text: string;
  /** 0..1 of the bar. */
  readonly fill: number;
  readonly good: boolean;
  /** 0..1 of the screen. */
  readonly x: number;
  readonly y: number;
}

interface Chip {
  readonly root: HTMLDivElement;
  readonly text: HTMLDivElement;
  readonly fill: HTMLDivElement;
}

export class FreezeHud {
  private readonly finder: HTMLDivElement;
  private readonly clock: HTMLDivElement;
  private readonly time: HTMLDivElement;
  private readonly gauges: HTMLDivElement;
  private readonly tag: HTMLDivElement;
  private readonly flash: HTMLDivElement;
  private chips = new Map<number, Chip>();

  constructor(hud: TableHud) {
    hud.box.classList.add('ff');
    this.finder = el('ff-finder', hud.box);
    this.gauges = el('ff-gauges', hud.box);
    this.tag = el('ff-tag', this.gauges, '이렇게!');
    this.clock = el('ff-clock', hud.box);
    this.time = el('ff-time', this.clock);
    this.flash = el('ff-flash', hud.box);
  }

  /** How much of the round is left, 0..1; null when nothing is being timed. */
  timer(left: number | null): void {
    setHidden(this.clock, left === null);
    setHidden(this.finder, left === null);
    if (left === null) return;
    this.time.style.transform = `scaleX(${left})`;
    setFlag(this.clock, 'data-late', left < 0.3);
  }

  target(at: { x: number; y: number } | null): void {
    setHidden(this.tag, at === null);
    if (at) place(this.tag, at.x, at.y);
  }

  show(gauges: readonly Gauge[]): void {
    for (const [id, chip] of this.chips) {
      if (gauges.some((g) => g.id === id)) continue;
      chip.root.remove();
      this.chips.delete(id);
    }
    for (const gauge of gauges) {
      let chip = this.chips.get(gauge.id);
      if (!chip) {
        const root = el('ff-chip', this.gauges);
        const text = el('ff-chip-text', root);
        chip = { root, text, fill: el('ff-chip-fill', el('ff-chip-bar', root)) };
        this.chips.set(gauge.id, chip);
      }
      chip.root.style.setProperty('--pc', gauge.color);
      place(chip.root, gauge.x, gauge.y);
      setText(chip.text, gauge.text);
      setFlag(chip.root, 'data-good', gauge.good);
      chip.fill.style.transform = `scaleX(${gauge.fill})`;
    }
  }

  /** The picture is taken. */
  snap(): void {
    this.flash.classList.remove('ff-go');
    void this.flash.offsetWidth;
    this.flash.classList.add('ff-go');
  }
}

function place(node: HTMLElement, x: number, y: number): void {
  node.style.left = `${(x * 100).toFixed(2)}%`;
  node.style.top = `${(y * 100).toFixed(2)}%`;
}
