import './ski.css';
import { el, setHidden, setText } from '../brawl/hud.js';
import { TableHud } from '../table/hud.js';

export interface EdgeRow {
  readonly name: string;
  readonly color: string;
  /** -1..1, where the edge is. */
  readonly edge: number;
  /** -1..1 where the line wants it; null where no line is drawn. */
  readonly target: number | null;
  readonly text: string;
  readonly warning: string | null;
}

interface Row {
  readonly root: HTMLDivElement;
  readonly name: HTMLElement;
  readonly needle: HTMLElement;
  readonly target: HTMLElement;
  readonly text: HTMLElement;
  readonly warning: HTMLElement;
}

/** The table stickers, and an edge gauge for each skier. */
export class SkiHud extends TableHud {
  private readonly clock: HTMLDivElement;
  private readonly clockNote: HTMLDivElement;
  private readonly clockBox: HTMLDivElement;
  private readonly edges: HTMLDivElement;
  private rows: Row[] = [];
  private made = '';

  constructor(root: HTMLElement) {
    super(root, '알파인 스키');
    this.box.classList.add('ski');
    this.clockBox = this.sticker('right', 'ski-clock');
    this.clock = el('ski-time', this.clockBox);
    this.clockNote = el('ski-note', this.clockBox);
    this.edges = this.sticker('left', 'ski-edges');
  }

  time(text: string | null, note = ''): void {
    setHidden(this.clockBox, text === null);
    if (text === null) return;
    setText(this.clock, text);
    setText(this.clockNote, note);
  }

  gauges(rows: readonly EdgeRow[]): void {
    setHidden(this.edges, rows.length === 0);
    const cast = rows.map((row) => `${row.name}:${row.color}`).join();
    if (cast !== this.made) {
      this.made = cast;
      this.edges.replaceChildren();
      this.rows = rows.map((row) => {
        const root = el('ski-edge', this.edges);
        root.style.setProperty('--pc', row.color);
        const name = el('ski-edge-name', root);
        const gauge = el('ski-gauge', root);
        const target = el('ski-target', gauge);
        const needle = el('ski-needle', gauge);
        return { root, name, needle, target, text: el('ski-edge-text', root), warning: el('ski-warning', root) };
      });
    }
    rows.forEach((row, i) => {
      const view = this.rows[i]!;
      setText(view.name, row.name);
      setText(view.text, row.text);
      setHidden(view.warning, row.warning === null);
      setText(view.warning, row.warning ?? '');
      view.needle.style.left = `${50 + Math.max(-1, Math.min(1, row.edge)) * 50}%`;
      setHidden(view.target, row.target === null);
      view.target.style.left = `${50 + Math.max(-1, Math.min(1, row.target ?? 0)) * 50}%`;
    });
  }
}
