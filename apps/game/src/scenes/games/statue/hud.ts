import './statue.css';
import { el, setFlag, setHidden, setText, type Portraits } from '../brawl/hud.js';
import type { FighterKey } from '../brawl/types.js';
import { bestStops, type StatuePhase, type StatueRacer, type StatueState } from '../statueState.js';
import type { TableHud } from '../table/hud.js';

/** The stickers only this game has: the light in words, and the practice cards. */

const WORDS: Readonly<Partial<Record<StatuePhase, string>>> = { green: '달려!', amber: '준비…', red: '멈춰!' };
const LINE_Y = 0.62;

export interface Person {
  readonly id: number;
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
}

interface Drill {
  readonly root: HTMLDivElement;
  readonly face: HTMLImageElement;
  readonly name: HTMLDivElement;
  readonly main: HTMLDivElement;
  readonly sub: HTMLDivElement;
  readonly best: HTMLDivElement;
  readonly graph: HTMLCanvasElement;
}

export class StatueHud {
  private readonly veil: HTMLDivElement;
  private readonly light: HTMLDivElement;
  private readonly word: HTMLDivElement;
  private readonly note: HTMLDivElement;
  private readonly row: HTMLDivElement;
  private drills: Drill[] = [];
  private cast = '';

  constructor(hud: TableHud) {
    hud.box.classList.add('sr');
    this.veil = el('sr-veil', hud.box);
    hud.box.prepend(this.veil);
    this.light = hud.sticker('left', 'sr-light');
    for (const tone of ['red', 'amber', 'green']) el('sr-lamp', this.light).dataset['lamp'] = tone;
    this.word = el('sr-word', this.light);
    this.note = hud.sticker('right', 'sr-note');
    this.row = el('sr-drills', hud.box);
  }

  show(phase: StatuePhase, note: string): void {
    const word = WORDS[phase];
    setHidden(this.light, word === undefined);
    if (word !== undefined) {
      setText(this.word, word);
      this.light.dataset['on'] = phase;
    }
    this.veil.dataset['on'] = phase;
    setHidden(this.note, note === '' || phase === 'finish');
    setText(this.note, note);
  }

  /** Practice: what each arm measured, while it measures it. */
  practice(state: StatueState | null, people: readonly Person[], portraits: Portraits): void {
    setHidden(this.row, state === null || state.phase === 'finish');
    if (!state) return;
    const cast = people.map((p) => `${p.id}:${p.key}`).join();
    if (cast !== this.cast) {
      this.cast = cast;
      this.row.replaceChildren();
      this.row.dataset['many'] = String(people.length > 4);
      this.drills = people.map(() => drill(this.row));
    }
    people.forEach((person, i) => {
      const racer = state.racers.find((r) => r.id === person.id);
      const card = this.drills[i];
      if (!racer || !card) return;
      this.fill(card, state, racer, person, portraits);
    });
  }

  private fill(card: Drill, state: StatueState, racer: StatueRacer, person: Person, portraits: Portraits): void {
    const line = state.config.catchRateDegPerSec;
    card.root.style.setProperty('--pc', person.color);
    const url = portraits[person.key];
    if (url && card.face.getAttribute('src') !== url) card.face.src = url;
    setText(card.name, person.name);
    const red = state.phase === 'red';
    const last = racer.attempts[racer.attempts.length - 1];
    setText(card.main, last === undefined ? '—' : last.stopped ? `${last.ms}ms` : '못 멈춤');
    const live = !racer.present ? '연결 끊김' : racer.stalled ? '신호 없음' : `${racer.rate.toFixed(1)}°/s ${red ? (racer.rate > line ? '움직여!' : '멈춤') : ''}`;
    setText(card.sub, live);
    setFlag(card.root, 'data-moving', red && racer.rate > line);
    const best = bestStops(racer, 3);
    setText(card.best, `최고 ${best.length ? best.join('·') : '—'} (${racer.attempts.length}/${state.config.attempts})`);
    drawTrace(card.graph, state, racer, person.color);
  }
}

function drill(row: HTMLDivElement): Drill {
  const root = el('sr-drill', row);
  const head = el('sr-drill-head', root);
  const face = document.createElement('img');
  face.alt = '';
  head.append(face);
  const name = el('sr-drill-name', head);
  const main = el('sr-drill-main', root);
  const sub = el('sr-drill-sub', root);
  const graph = document.createElement('canvas');
  graph.width = 160;
  graph.height = 70;
  root.append(graph);
  const best = el('sr-drill-best', root);
  return { root, face, name, main, sub, best, graph };
}

/**
 * Square root, not linear: on a 0-900 deg/s linear axis the catch line sits
 * flat on the floor, where nobody can see which side of it they are on.
 */
function drawTrace(canvas: HTMLCanvasElement, state: StatueState, racer: StatueRacer, color: string): void {
  const g = canvas.getContext('2d');
  if (!g) return;
  const { width: w, height: h } = canvas;
  const { traceSeconds, maxRateDegPerSec: max, catchRateDegPerSec: line } = state.config;
  const newest = Math.max(state.clock, traceSeconds);
  const oldest = newest - traceSeconds;
  const x = (t: number): number => ((t - oldest) / traceSeconds) * w;
  const y = (rate: number): number => h - 3 - Math.sqrt(Math.min(Math.max(rate, 0), max) / max) * (h - 6);
  g.clearRect(0, 0, w, h);
  if (state.phase === 'red') {
    const from = Math.max(0, x(state.clock - state.redElapsed));
    g.fillStyle = 'rgb(238 59 36 / 0.25)';
    g.fillRect(from, 0, w - from, h);
  }
  // The catch line, drawn where it can be seen rather than to scale with the floor.
  g.strokeStyle = '#ee3b24';
  g.lineWidth = 3;
  g.setLineDash([7, 5]);
  g.beginPath();
  g.moveTo(0, Math.min(y(line), h * (1 - LINE_Y * 0.1)));
  g.lineTo(w, Math.min(y(line), h * (1 - LINE_Y * 0.1)));
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = color;
  g.lineWidth = 5;
  g.lineJoin = 'round';
  g.beginPath();
  let started = false;
  for (const sample of racer.trace) {
    if (sample.t < oldest) continue;
    if (started) g.lineTo(x(sample.t), y(sample.rate));
    else g.moveTo(x(sample.t), y(sample.rate));
    started = true;
  }
  g.stroke();
}
