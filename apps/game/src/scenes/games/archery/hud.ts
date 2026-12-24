import './hud.css';
import { el, setFlag, setHidden, setText, type Portraits } from '../brawl/hud.js';
import type { FighterKey } from '../brawl/types.js';

/** One strip per archer, under their own part of the screen. */

export interface LaneInfo {
  readonly id: number;
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
  readonly score: number;
  /** This end's arrows, in order: a ring, M, or a dash for one not shot. */
  readonly arrows: readonly string[];
  /** What the game is waiting for from this player. */
  readonly status: string;
  /** The one thing they are waited on for, big over their lane; null if nothing. */
  readonly ask: string | null;
  readonly elevation: string;
  /** 0..1 */
  readonly draw: number;
  readonly tired: boolean;
  readonly away: boolean;
  /** Practice only: the numbers and the shake curve. */
  readonly practice: PracticeInfo | null;
}

export interface PracticeInfo {
  readonly live: string;
  readonly last: string;
  readonly trace: ReadonlyArray<{ readonly atMs: number; readonly rate: number }>;
  readonly mean: number;
  /** The curve is of a shot already gone: mark where the string went. */
  readonly shot: boolean;
  readonly color: string;
}

interface LaneView {
  readonly root: HTMLDivElement;
  readonly face: HTMLImageElement;
  readonly name: HTMLDivElement;
  readonly score: HTMLDivElement;
  readonly slots: HTMLDivElement;
  readonly status: HTMLDivElement;
  readonly elevation: HTMLDivElement;
  readonly fill: HTMLDivElement;
  readonly ask: HTMLDivElement;
  readonly practice: HTMLDivElement;
  readonly live: HTMLDivElement;
  readonly last: HTMLDivElement;
  readonly graph: HTMLCanvasElement;
  drawn: string;
}

export class ArcheryHud {
  readonly box: HTMLDivElement;
  private lanes = new Map<number, LaneView>();

  constructor(parent: HTMLElement) {
    this.box = el('ar', parent);
  }

  build(infos: ReadonlyArray<Pick<LaneInfo, 'id' | 'color'>>): void {
    this.box.replaceChildren();
    this.box.dataset['lanes'] = String(infos.length);
    this.lanes = new Map(
      infos.map(({ id, color }) => {
        const root = el('ar-lane', this.box);
        root.style.setProperty('--pc', color);
        const ask = el('ar-ask', root);
        const bottom = el('ar-bottom', root);
        const practice = el('ar-practice', bottom);
        const live = el('ar-live', practice);
        const graph = document.createElement('canvas');
        graph.width = 360;
        graph.height = 90;
        practice.append(graph);
        const last = el('ar-last', practice);
        const card = el('ar-card', bottom);
        const status = el('ar-status', card);
        const head = el('ar-head', card);
        const face = document.createElement('img');
        face.alt = '';
        face.className = 'ar-face';
        head.append(face);
        const who = el('ar-who', head);
        const name = el('ar-name', who);
        const slots = el('ar-slots', who);
        const score = el('ar-score', head);
        const meter = el('ar-meter', card);
        const elevation = el('ar-elevation', meter);
        const fill = el('ar-fill', el('ar-bar', meter));
        return [id, { root, face, name, score, slots, status, elevation, fill, ask, practice, live, last, graph, drawn: '' }];
      }),
    );
  }

  show(info: LaneInfo, portraits: Portraits): void {
    const view = this.lanes.get(info.id);
    if (!view) return;
    const url = portraits[info.key];
    if (url && view.face.getAttribute('src') !== url) view.face.src = url;
    setText(view.name, info.name);
    setText(view.score, String(info.score));
    setText(view.status, info.status);
    setText(view.elevation, info.elevation);
    const slots = info.arrows.join('|');
    if (view.slots.dataset['all'] !== slots) {
      view.slots.dataset['all'] = slots;
      view.slots.replaceChildren();
      for (const arrow of info.arrows) setFlag(el('ar-slot', view.slots, arrow), 'data-empty', arrow === '');
    }
    view.fill.style.transform = `scaleX(${info.draw.toFixed(3)})`;
    setFlag(view.root, 'data-tired', info.tired);
    setFlag(view.root, 'data-away', info.away);
    setHidden(view.ask, info.ask === null);
    if (info.ask !== null) setText(view.ask, info.ask);
    setHidden(view.practice, info.practice === null);
    if (info.practice) this.practise(view, info.practice);
  }

  /** The shake against time over one hold, with its mean and where the string went. */
  private practise(view: LaneView, info: PracticeInfo): void {
    setText(view.live, info.live);
    setText(view.last, info.last);
    const { trace } = info;
    const key = `${trace.length}:${trace[trace.length - 1]?.atMs ?? 0}:${info.shot ? 1 : 0}`;
    if (key === view.drawn) return;
    view.drawn = key;
    const g = view.graph.getContext('2d');
    if (!g) return;
    const { width, height } = view.graph;
    g.clearRect(0, 0, width, height);
    g.font = "800 22px 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";
    g.fillStyle = '#8a6a50';
    if (trace.length === 0) {
      g.textAlign = 'center';
      g.fillText('당기면 손떨림 곡선이 그려져', width / 2, height / 2 + 8);
      return;
    }
    const span = Math.max(2000, trace[trace.length - 1]!.atMs);
    const peak = Math.max(10, ...trace.map((s) => s.rate));
    const px = (ms: number): number => (ms / span) * (width - 8) + 4;
    const py = (rate: number): number => height - 6 - (Math.min(rate, peak) / peak) * (height - 16);
    if (info.shot && info.mean > 0) {
      g.strokeStyle = '#b79b82';
      g.lineWidth = 3;
      g.setLineDash([10, 8]);
      g.beginPath();
      g.moveTo(0, py(info.mean));
      g.lineTo(width, py(info.mean));
      g.stroke();
      g.setLineDash([]);
    }
    g.strokeStyle = info.color;
    g.lineWidth = 6;
    g.lineJoin = 'round';
    g.beginPath();
    trace.forEach((s, i) => (i === 0 ? g.moveTo(px(s.atMs), py(s.rate)) : g.lineTo(px(s.atMs), py(s.rate))));
    g.stroke();
    if (info.shot) {
      g.fillStyle = '#ee3b24';
      g.fillRect(px(trace[trace.length - 1]!.atMs) - 3, 0, 6, height);
    }
    g.fillStyle = '#8a6a50';
    g.textAlign = 'left';
    g.fillText(`흔들림 0~${peak.toFixed(0)}`, 6, 22);
  }

  hide(hidden: boolean): void {
    setHidden(this.box, hidden);
  }

  dispose(): void {
    this.box.remove();
  }
}
