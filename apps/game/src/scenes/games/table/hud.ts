import './hud.css';
import { ROSTER } from '../brawl/roster.js';
import type { FighterKey } from '../brawl/types.js';
import { el, setFlag, setHidden, setText, type Portraits } from '../brawl/hud.js';

/**
 * The stickers over the picture, for every game that is not the brawl or the
 * race: a heading, a card per player, big words, a hint, and the results.
 *
 * Call the same method every frame with what is true now; nothing is written to
 * the page unless it changed.
 */

export interface CardInfo {
  readonly id: number;
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
  /** The number that matters: a score, a time, a distance. */
  readonly main: string;
  /** One short line under it. */
  readonly sub?: string;
  /** Whose turn it is. */
  readonly active?: boolean;
  /** Out of it: gone, finished, knocked out. */
  readonly out?: boolean;
}

export interface ResultRow extends Omit<CardInfo, 'active' | 'out'> {
  readonly place: number;
}

export type Tone = 'sun' | 'good' | 'bad' | 'cool';
export type Side = 'left' | 'right';

interface CardView {
  readonly root: HTMLDivElement;
  readonly name: HTMLDivElement;
  readonly main: HTMLDivElement;
  readonly sub: HTMLDivElement;
  readonly face: HTMLImageElement;
}

export class TableHud {
  /** For whatever only one game has. Uses --u, one percent of the screen's height. */
  readonly box: HTMLDivElement;
  private readonly loading: HTMLDivElement;
  private readonly fill: HTMLDivElement;
  private readonly top: HTMLDivElement;
  private readonly heading: HTMLDivElement;
  private readonly subheading: HTMLDivElement;
  private readonly sides: Record<Side, HTMLDivElement>;
  private readonly foot: HTMLDivElement;
  private readonly row: HTMLDivElement;
  private readonly hintLine: HTMLDivElement;
  private readonly calls: HTMLDivElement;
  private readonly results: HTMLDivElement;
  private cards: CardView[] = [];
  private cast = '';
  private resultsCast = '';

  constructor(root: HTMLElement, title: string) {
    this.box = el('tb', root);
    this.loading = el('tb-loading', this.box);
    el('tb-logo', this.loading, title);
    this.fill = el('tb-load-fill', el('tb-load-bar', this.loading));

    this.top = el('tb-top', this.box);
    this.heading = el('tb-heading', this.top);
    this.subheading = el('tb-subheading', this.top);
    this.sides = { left: el('tb-side tb-left', this.box), right: el('tb-side tb-right', this.box) };
    this.foot = el('tb-foot', this.box);
    this.row = el('tb-cards', this.foot);
    this.hintLine = el('tb-hint', this.foot);
    this.calls = el('tb-calls', this.box);
    this.results = el('tb-results', this.box);
    this.results.hidden = true;
    this.banner(null);
    this.hint(null);
  }

  /** 0..1 while loading; null takes the loading screen away. */
  progress(done: number | null): void {
    setHidden(this.loading, done === null);
    if (done !== null) this.fill.style.transform = `scaleX(${done})`;
  }

  /** Top middle: what is going on, and a smaller line under it. */
  banner(text: string | null, sub?: string): void {
    setHidden(this.top, text === null);
    if (text !== null) setText(this.heading, text);
    setHidden(this.subheading, !sub);
    if (sub) setText(this.subheading, sub);
  }

  /** Bottom: how to play, in one line. */
  hint(text: string | null): void {
    setHidden(this.hintLine, text === null);
    if (text !== null) setText(this.hintLine, text);
  }

  /** An empty sticker at one side of the screen, for a game's own instruments. */
  sticker(side: Side, className = ''): HTMLDivElement {
    return el(`tb-sticker ${className}`.trim(), this.sides[side]);
  }

  /** One card per player along the bottom, up to ten. */
  showCards(infos: readonly CardInfo[], portraits: Portraits): void {
    const cast = infos.map((info) => `${info.id}:${info.key}`).join();
    if (cast !== this.cast) {
      this.cast = cast;
      this.row.replaceChildren();
      this.row.dataset['size'] = infos.length > 7 ? 'small' : infos.length > 4 ? 'medium' : 'large';
      this.cards = infos.map(() => card(this.row));
    }
    infos.forEach((info, i) => {
      const view = this.cards[i]!;
      fillCard(view, info, portraits);
      setText(view.main, info.main);
      setFlag(view.root, 'data-active', info.active === true);
      setFlag(view.root, 'data-out', info.out === true);
    });
  }

  /** One big word in the middle, gone by itself. */
  call(text: string, tone: Tone = 'sun', sub?: string): void {
    this.calls.replaceChildren();
    const word = el('tb-call', this.calls, text);
    word.dataset['tone'] = tone;
    if (sub) el('tb-call-sub', this.calls, sub);
    // Its own animation ends it; the timer is for a tab that was not drawing.
    const gone = [...this.calls.children];
    setTimeout(() => {
      for (const node of gone) node.remove();
    }, 1700);
  }

  /** The end: everybody in order. Pass the same rows every frame. */
  showResults(title: string, rows: readonly ResultRow[], portraits: Portraits, foot = '한 번 더: A   ·   로비: HOME'): void {
    setHidden(this.results, false);
    setHidden(this.foot, true);
    this.banner(null);
    const cast = title + rows.map((row) => `${row.id}:${row.place}:${row.main}:${row.sub ?? ''}:${portraits[row.key] ? 1 : 0}`).join();
    if (cast === this.resultsCast) return;
    this.resultsCast = cast;
    this.results.replaceChildren();
    el('tb-results-title', this.results, title);
    const list = el('tb-rows', this.results);
    setFlag(list, 'data-many', rows.length > 5);
    // Down the first column, then down the second.
    list.style.gridTemplateRows = `repeat(${rows.length > 5 ? Math.ceil(rows.length / 2) : rows.length}, auto)`;
    rows.forEach((row, i) => {
      const line = el('tb-row', list);
      line.style.setProperty('--i', String(i));
      setFlag(line, 'data-first', row.place === 1);
      el('tb-row-place', line, String(row.place));
      const view = card(line);
      fillCard(view, row, portraits);
      setText(view.main, row.main);
    });
    el('tb-results-foot', this.results, foot);
  }

  hideResults(): void {
    setHidden(this.results, true);
    setHidden(this.foot, false);
    this.resultsCast = '';
  }

  dispose(): void {
    this.box.remove();
  }
}

function card(parent: HTMLElement): CardView {
  const root = el('tb-card', parent);
  const picture = el('tb-face', root);
  const face = document.createElement('img');
  face.alt = '';
  face.hidden = true;
  picture.append(face);
  const text = el('tb-card-text', root);
  return { root, face, name: el('tb-name', text), main: el('tb-main', text), sub: el('tb-sub', text) };
}

function fillCard(view: CardView, info: Pick<CardInfo, 'key' | 'name' | 'color' | 'sub'>, portraits: Portraits): void {
  setText(view.name, info.name);
  setText(view.sub, info.sub ?? '');
  if (view.root.style.getPropertyValue('--pc') !== info.color) view.root.style.setProperty('--pc', info.color);
  const url = portraits[info.key];
  if (url && view.face.getAttribute('src') !== url) {
    view.face.src = url;
    view.face.hidden = false;
    view.face.alt = ROSTER[info.key].name;
  }
}
