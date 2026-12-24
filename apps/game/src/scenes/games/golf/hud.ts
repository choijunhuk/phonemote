import './hud.css';
import { el, setFlag, setHidden, setText, type Portraits } from '../brawl/hud.js';
import type { FighterKey } from '../brawl/types.js';
import type { Rect } from '../table/panes.js';

/**
 * The course stickers: per part of the screen, a map of the hole, what the
 * ground and air will do, the shot's numbers and a meter; and on a round, the
 * cards of everybody playing.
 */

export interface MapInfo {
  /** Metres: the pin's distance from the tee. */
  readonly length: number;
  readonly greenRadius: number;
  readonly bunkers: ReadonlyArray<{ readonly x: number; readonly y: number; readonly radiusM: number }>;
  readonly flags: readonly number[];
  readonly balls: ReadonlyArray<{ readonly x: number; readonly y: number; readonly color: string; readonly big: boolean }>;
  /** Where earlier shots finished, and what they scatter into. */
  readonly marks: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly spread: { readonly x: number; readonly y: number; readonly rx: number; readonly ry: number } | null;
  /** Practice putting: the view is the green, not a whole hole. */
  readonly putting: boolean;
}

export interface Meter {
  readonly label: string;
  /** 0..1 */
  readonly fill: number;
  /** The part of the bar that does the job, 0..1, or null. */
  readonly band: readonly [number, number] | null;
  /** -1 left .. 1 right, or null for no accuracy needle. */
  readonly needle: number | null;
  readonly needleLabel: string;
}

export interface PaneInfo {
  readonly id: number;
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
  readonly club: string;
  readonly lie: string;
  /** The big number: how far to the cup, or how far the last one went. */
  readonly big: string;
  readonly bigLabel: string;
  readonly count: string;
  readonly lines: readonly string[];
  readonly meter: Meter | null;
  readonly map: MapInfo;
  readonly conditions: readonly string[];
  readonly ask: string | null;
  readonly note: string | null;
}

export interface ScoreInfo {
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
  readonly strokes: string;
  readonly total: string;
  readonly active: boolean;
  readonly away: boolean;
}

interface PaneView {
  readonly root: HTMLDivElement;
  readonly map: HTMLCanvasElement;
  readonly conditions: HTMLDivElement;
  readonly face: HTMLImageElement;
  readonly name: HTMLDivElement;
  readonly club: HTMLDivElement;
  readonly big: HTMLDivElement;
  readonly bigLabel: HTMLDivElement;
  readonly count: HTMLDivElement;
  readonly lines: HTMLDivElement;
  readonly meter: HTMLDivElement;
  readonly meterLabel: HTMLDivElement;
  readonly fill: HTMLDivElement;
  readonly band: HTMLDivElement;
  readonly accuracy: HTMLDivElement;
  readonly needle: HTMLDivElement;
  readonly needleLabel: HTMLDivElement;
  readonly ask: HTMLDivElement;
  readonly note: HTMLDivElement;
  drawn: string;
}

export class GolfHud {
  readonly box: HTMLDivElement;
  private readonly panes: HTMLDivElement;
  private readonly scores: HTMLDivElement;
  private readonly pin: HTMLDivElement;
  private views: PaneView[] = [];
  private layout = '';
  private scoreCast = '';

  constructor(parent: HTMLElement) {
    this.box = el('gf', parent);
    this.panes = el('gf-panes', this.box);
    this.pin = el('gf-pin', this.box);
    this.scores = el('gf-scores', this.box);
    this.pin.hidden = true;
  }

  hide(hidden: boolean): void {
    setHidden(this.box, hidden);
  }

  /** A distance tag over the flag, `at` in 0..1 of the screen; null takes it away. */
  marker(at: { x: number; y: number } | null, text: string): void {
    setHidden(this.pin, at === null);
    if (!at) return;
    this.pin.style.left = `${(at.x * 100).toFixed(2)}%`;
    this.pin.style.top = `${(at.y * 100).toFixed(2)}%`;
    setText(this.pin, text);
  }

  show(rects: readonly Rect[], infos: readonly PaneInfo[], portraits: Portraits): void {
    const layout = JSON.stringify(rects);
    if (layout !== this.layout) {
      this.layout = layout;
      this.panes.replaceChildren();
      this.box.dataset['panes'] = String(rects.length);
      this.views = rects.map((rect) => this.pane(rect));
    }
    infos.forEach((info, i) => {
      const view = this.views[i];
      if (view) this.fill(view, info, portraits);
    });
  }

  private pane(rect: Rect): PaneView {
    const root = el('gf-pane', this.panes);
    Object.assign(root.style, { left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` });
    const side = el('gf-side', root);
    const map = document.createElement('canvas');
    map.className = 'gf-map';
    map.width = 180;
    map.height = 300;
    side.append(map);
    const conditions = el('gf-conditions', root);
    const card = el('gf-card', root);
    const head = el('gf-head', card);
    const face = document.createElement('img');
    face.alt = '';
    face.className = 'gf-face';
    head.append(face);
    const who = el('gf-who', head);
    const name = el('gf-name', who);
    const club = el('gf-club', who);
    const stats = el('gf-stats', card);
    const bigBox = el('gf-bigbox', stats);
    const bigLabel = el('gf-biglabel', bigBox);
    const big = el('gf-big', bigBox);
    const count = el('gf-count', stats);
    const lines = el('gf-lines', card);
    const meter = el('gf-meter', root);
    const meterLabel = el('gf-meterlabel', meter);
    const bar = el('gf-bar', meter);
    const fill = el('gf-fill', bar);
    const band = el('gf-band', bar);
    const accuracy = el('gf-accuracy', meter);
    const needle = el('gf-needle', accuracy);
    const needleLabel = el('gf-meterlabel', meter);
    const ask = el('gf-ask', root);
    const note = el('gf-note', root);
    return { root, map, conditions, face, name, club, big, bigLabel, count, lines, meter, meterLabel, fill, band, accuracy, needle, needleLabel, ask, note, drawn: '' };
  }

  private fill(view: PaneView, info: PaneInfo, portraits: Portraits): void {
    view.root.style.setProperty('--pc', info.color);
    const url = portraits[info.key];
    if (url && view.face.getAttribute('src') !== url) view.face.src = url;
    setText(view.name, info.name);
    setText(view.club, `${info.club} · ${info.lie}`);
    setText(view.bigLabel, info.bigLabel);
    setText(view.big, info.big);
    setText(view.count, info.count);
    setText(view.lines, info.lines.join('\n'));
    setText(view.conditions, info.conditions.join('\n'));
    setHidden(view.conditions, info.conditions.length === 0);
    setHidden(view.ask, info.ask === null);
    if (info.ask !== null) setText(view.ask, info.ask);
    setHidden(view.note, info.note === null);
    if (info.note !== null) setText(view.note, info.note);
    const { meter } = info;
    setHidden(view.meter, meter === null);
    if (meter) {
      setText(view.meterLabel, meter.label);
      view.fill.style.transform = `scaleX(${meter.fill.toFixed(3)})`;
      setHidden(view.band, meter.band === null);
      if (meter.band) {
        view.band.style.left = `${meter.band[0] * 100}%`;
        view.band.style.width = `${Math.max(0.02, meter.band[1] - meter.band[0]) * 100}%`;
      }
      setFlag(view.meter, 'data-in', meter.band !== null && meter.fill >= meter.band[0] && meter.fill <= meter.band[1]);
      setHidden(view.accuracy, meter.needle === null);
      setHidden(view.needleLabel, meter.needle === null);
      if (meter.needle !== null) {
        view.needle.style.left = `${50 + Math.max(-1, Math.min(1, meter.needle)) * 46}%`;
        setText(view.needleLabel, meter.needleLabel);
      }
    }
    const key = JSON.stringify(info.map);
    if (key !== view.drawn) {
      view.drawn = key;
      drawMap(view.map, info.map);
    }
  }

  cards(cards: readonly ScoreInfo[], portraits: Portraits): void {
    const cast = JSON.stringify(cards) + Object.keys(portraits).length;
    if (cast === this.scoreCast) return;
    this.scoreCast = cast;
    this.scores.replaceChildren();
    for (const info of cards) {
      const row = el('gf-score', this.scores);
      row.style.setProperty('--pc', info.color);
      setFlag(row, 'data-active', info.active);
      setFlag(row, 'data-away', info.away);
      const face = document.createElement('img');
      face.alt = '';
      face.src = portraits[info.key] ?? '';
      row.append(face);
      el('gf-score-name', row, info.name);
      el('gf-score-strokes', row, info.strokes);
      el('gf-score-total', row, info.total);
    }
  }

  dispose(): void {
    this.box.remove();
  }
}

/** The hole from above, tee at the bottom. */
function drawMap(canvas: HTMLCanvasElement, map: MapInfo): void {
  const g = canvas.getContext('2d');
  if (!g) return;
  const { width, height } = canvas;
  g.clearRect(0, 0, width, height);
  const top = map.length * 1.12 + 2;
  const bottom = -map.length * 0.05 - 0.5;
  const along = height / (top - bottom);
  // Across and along part company on a long hole, or the fairway is a hair.
  const across = map.putting ? along : Math.min(width / 96, along * 3.2);
  const px = (x: number): number => Math.min(width - 6, Math.max(6, width / 2 + x * across));
  const py = (y: number): number => Math.min(height - 6, Math.max(6, height - (y - bottom) * along));
  const oval = (x: number, y: number, rx: number, ry: number, color: string): void => {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(px(x), py(y), Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
    g.fill();
  };
  g.fillStyle = '#3f9a4a';
  g.fillRect(0, 0, width, height);
  if (!map.putting) {
    g.fillStyle = '#74d162';
    g.fillRect(px(-18), py(map.length), 36 * across, (map.length + 5) * along);
    for (const k of map.bunkers) oval(k.x, k.y, k.radiusM * across, k.radiusM * along, '#f4d58d');
  }
  if (map.greenRadius > 0) oval(0, map.length, map.greenRadius * across, map.greenRadius * along, '#a8ee8c');
  g.font = "900 22px 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";
  g.textBaseline = 'middle';
  for (const metres of map.flags) {
    g.fillStyle = '#fdf6e3';
    g.fillRect(px(-18), py(metres) - 1, 36 * across, 3);
    g.fillText(`${metres}`, 6, py(metres) - 12);
  }
  for (const mark of map.marks) oval(mark.x, mark.y, 4, 4, '#ffffffaa');
  if (map.spread) {
    g.strokeStyle = '#ffffff';
    g.lineWidth = 3;
    g.beginPath();
    g.ellipse(px(map.spread.x), py(map.spread.y), Math.max(5, map.spread.rx * across), Math.max(5, map.spread.ry * along), 0, 0, Math.PI * 2);
    g.stroke();
  }
  if (map.greenRadius > 0) {
    g.fillStyle = '#24140f';
    g.fillRect(px(0) - 2, py(map.length) - 26, 4, 26);
    g.fillStyle = '#ee3b24';
    g.beginPath();
    g.moveTo(px(0) + 2, py(map.length) - 26);
    g.lineTo(px(0) + 24, py(map.length) - 19);
    g.lineTo(px(0) + 2, py(map.length) - 12);
    g.fill();
  }
  for (const ball of map.balls) {
    oval(ball.x, ball.y, ball.big ? 10 : 7, ball.big ? 10 : 7, '#24140f');
    oval(ball.x, ball.y, ball.big ? 7 : 4.5, ball.big ? 7 : 4.5, ball.color);
  }
}
