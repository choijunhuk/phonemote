import './bowling.css';
import { el, setFlag, setHidden, setText } from '../brawl/hud.js';
import { TableHud } from '../table/hud.js';
import { frameMarks } from './marks.js';

export interface SheetRow {
  readonly name: string;
  readonly color: string;
  readonly frames: ReadonlyArray<readonly number[]>;
  /** Running totals, null while a bonus ball is still owed. */
  readonly totals: ReadonlyArray<number | null>;
  readonly score: number;
  readonly active: boolean;
  readonly away: boolean;
}

export interface Reading {
  readonly name: string;
  readonly color: string;
  readonly status: string;
  readonly lines: readonly string[];
}

/** The table stickers, a ten-frame sheet, the practice numbers and a power bar. */
export class BowlingHud extends TableHud {
  private readonly sheet: HTMLDivElement;
  private readonly status: HTMLDivElement;
  private readonly table: HTMLDivElement;
  private readonly readings: HTMLDivElement;
  private readonly power: HTMLDivElement;
  private readonly level: HTMLElement;
  private readonly peak: HTMLElement;
  private drawn = '';
  private shown = '';

  constructor(root: HTMLElement) {
    super(root, '데스크 볼링');
    this.box.classList.add('bowl');
    this.sheet = el('bowl-sheet', this.box);
    this.table = el('bowl-table', this.sheet);
    this.status = el('bowl-status', this.sheet);
    this.readings = el('bowl-readings', this.box);
    this.power = this.sticker('right', 'bowl-power');
    el('bowl-power-title', this.power, '힘');
    const bar = el('bowl-bar', this.power);
    this.level = el('bowl-fill', bar);
    this.peak = el('bowl-peak', bar);
    this.meter(null);
  }

  /** `level` and `peak` 0..1; null puts the bar away. */
  meter(level: number | null, peak = 0): void {
    setHidden(this.power, level === null);
    if (level === null) return;
    this.level.style.height = `${level * 100}%`;
    setFlag(this.level, 'data-hot', level > 0.85);
    setHidden(this.peak, peak <= 0);
    this.peak.style.bottom = `${peak * 100}%`;
  }

  scores(rows: readonly SheetRow[] | null, status = ''): void {
    setHidden(this.sheet, rows === null);
    if (rows === null) return;
    setText(this.status, status);
    const key = JSON.stringify(rows);
    if (key === this.drawn) return;
    this.drawn = key;
    this.table.replaceChildren();
    for (const row of rows) {
      const line = el('bowl-row', this.table);
      line.style.setProperty('--pc', row.color);
      setFlag(line, 'data-active', row.active);
      setFlag(line, 'data-away', row.away);
      el('bowl-who', line, row.name);
      for (let frame = 0; frame < 10; frame++) {
        const cell = el('bowl-frame', line);
        setFlag(cell, 'data-now', row.active && frame === row.frames.length - 1);
        const balls = el('bowl-balls', cell);
        const marks = frameMarks(row.frames[frame] ?? []);
        for (let ball = 0; ball < (frame === 9 ? 3 : 2); ball++) {
          // A strike sits in the second box, where a paper sheet has it.
          const strike = frame < 9 && marks[0] === 'X';
          el('bowl-ball', balls, (strike ? (ball === 1 ? 'X' : '') : marks[ball]) || '');
        }
        el('bowl-total', cell, String(row.totals[frame] ?? ''));
      }
      el('bowl-score', line, String(row.score));
    }
  }

  practice(readings: readonly Reading[]): void {
    setHidden(this.readings, readings.length === 0);
    const key = JSON.stringify(readings);
    if (key === this.shown) return;
    this.shown = key;
    this.readings.replaceChildren();
    for (const reading of readings) {
      const root = el('bowl-reading', this.readings);
      root.style.setProperty('--pc', reading.color);
      el('bowl-reading-name', root, reading.name);
      el('bowl-reading-status', root, reading.status);
      el('bowl-reading-lines', root, reading.lines.join('\n'));
    }
  }
}
