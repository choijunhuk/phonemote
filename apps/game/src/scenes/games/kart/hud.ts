/**
 * The kart race's 2D layer. The 3D view draws each person's camera into one of
 * the rectangles `viewports` returns, and this draws that person's gauges over
 * the same rectangle.
 *
 * The toy-box look, and the select and results layouts, are the brawl's own
 * classes; kart/hud.css adds the road signs and checkered tape. As there,
 * `showRace` runs every frame and only patches what changed.
 */
import '../brawl/hud.css';
import './hud.css';
import { el, portrait, setFlag, setHidden, setText, type Portraits } from '../brawl/hud.js';
import { ROSTER } from '../brawl/roster.js';
import { FIGHTER_KEYS, type SeatInfo } from '../brawl/types.js';
import {
  ITEM_KEYS,
  TICK_HZ,
  TRACK_KEYS,
  type DriverKey,
  type DriverSpec,
  type ItemKey,
  type Kart,
  type KartSelectState,
  type RaceEvent,
  type RaceState,
  type TrackDef,
  type TrackKey,
} from './types.js';

export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Where each person's camera goes, as fractions of the screen from its top left. */
export function viewports(count: number): Viewport[] {
  if (count <= 1) return [{ x: 0, y: 0, w: 1, h: 1 }];
  if (count === 2) return [0, 0.5].map((x) => ({ x, y: 0, w: 0.5, h: 1 }));
  return Array.from({ length: Math.min(count, 4) }, (_, i) => ({ x: (i % 2) * 0.5, y: i < 2 ? 0 : 0.5, w: 0.5, h: 0.5 }));
}

export function placeLabel(place: number): string {
  return `${place}등`;
}

/** Minutes, seconds and hundredths. */
export function formatRaceTime(ticks: number): string {
  const hundredths = Math.round((Math.max(0, ticks) * 100) / TICK_HZ);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${Math.floor(hundredths / 6000)}:${two(Math.floor(hundredths / 100) % 60)}.${two(hundredths % 100)}`;
}

/** What the speedometer says: faster than the truth, which is a toy's. */
export function shownSpeed(metresPerSecond: number): number {
  return Math.round(Math.abs(metresPerSecond) * 6);
}

export interface Point {
  readonly x: number;
  readonly z: number;
}

/** A closed, smooth SVG path through the points, and a viewBox around it. */
export function outline(points: readonly Point[], margin = 0.12): { path: string; viewBox: string; size: number } {
  if (points.length < 3) return { path: '', viewBox: '0 0 1 1', size: 1 };
  const at = (i: number): Point => points[(i + points.length) % points.length]!;
  const round = (n: number): number => Math.round(n * 100) / 100;
  let path = `M${round(at(0).x)} ${round(at(0).z)}`;
  points.forEach((_, i) => {
    // Catmull-Rom through four neighbours, written as a cubic Bezier.
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    path += `C${round(b.x + (c.x - a.x) / 6)} ${round(b.z + (c.z - a.z) / 6)} ${round(c.x - (d.x - b.x) / 6)} ${round(c.z - (d.z - b.z) / 6)} ${round(c.x)} ${round(c.z)}`;
  });
  const xs = points.map((p) => p.x);
  const zs = points.map((p) => p.z);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...zs) - Math.min(...zs);
  const size = Math.max(w, h) * (1 + margin * 2) || 1;
  const left = Math.min(...xs) - (size - w) / 2;
  const top = Math.min(...zs) - (size - h) / 2;
  return { path: `${path}Z`, viewBox: `${round(left)} ${round(top)} ${round(size)} ${round(size)}`, size };
}

/** What the HUD needs to know that the contract keeps in the rules' data. */
export interface KartCatalog {
  readonly drivers: Readonly<Record<DriverKey, Pick<DriverSpec, 'bars'>>>;
  readonly tracks: Readonly<Record<TrackKey, Pick<TrackDef, 'name' | 'blurb' | 'points'>>>;
}

const INK = '#24140f';
const svg = (body: string): string =>
  `<svg viewBox="0 0 48 48" aria-hidden="true" stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;

const ICONS: Readonly<Record<ItemKey, { readonly name: string; readonly art: string }>> = {
  cola: {
    name: '콜라',
    art: svg('<rect x="13" y="8" width="22" height="34" rx="6" fill="#ee3b24"/><path d="M13 22q11 8 22 0v8q-11 8-22 0z" fill="#fff4dc" stroke="none"/><path d="M17 8h14M20 3l-2-1M28 3l3-2"/>'),
  },
  eraser: {
    name: '지우개',
    art: svg('<g transform="rotate(-28 24 24)"><rect x="6" y="15" width="36" height="18" rx="4" fill="#ff9db5"/><rect x="18" y="15" width="18" height="18" fill="#3da5ff"/></g>'),
  },
  jelly: {
    name: '젤리',
    art: svg('<path d="M8 40q0-30 16-30t16 30q-16 6-32 0z" fill="#8fe36b"/><path d="M16 24q2-7 7-8" fill="none" stroke="#fff"/>'),
  },
  popup: {
    name: '알림 폭탄',
    art: svg('<path d="M10 35q5-3 5-17 2-10 9-10t9 10q0 14 5 17z" fill="#ffc61a"/><path d="M20 40q4 4 8 0" fill="none"/><circle cx="37" cy="11" r="7" fill="#ee3b24"/>'),
  },
  bubble: {
    name: '비눗방울',
    art: svg('<circle cx="24" cy="24" r="18" fill="#bfeeff"/><path d="M14 22q1-8 9-10" fill="none" stroke="#fff" stroke-width="5"/><circle cx="31" cy="32" r="3" fill="#fff" stroke="none"/>'),
  },
  magnet: {
    name: '자석',
    art: svg('<path d="M9 8h10v18a5 5 0 0 0 10 0V8h10v18a15 15 0 0 1-30 0z" fill="#ee3b24"/><path d="M9 8h10v8H9zM29 8h10v8H29z" fill="#fff4dc"/>'),
  },
};

/** Phone notifications nobody needed, for the popup item. */
const NOTICES: ReadonlyArray<readonly [string, string, string]> = [
  ['냉장고', '반찬통이 읽음 표시를 남겼습니다', '#3da5ff'],
  ['엄마', '밥 먹고 레이스 해라 (방금)', '#ff4757'],
  ['만보기', '축하해요! 오늘 7걸음 달성', '#2ed573'],
  ['택배', '지우개가 문 앞에서 기다립니다', '#ffa502'],
  ['알람', '다시 알림 47번째입니다', '#8a5cf6'],
  ['저장 공간', '모찌 사진 9,999장을 정리할까요?', '#24140f'],
  ['날씨', '책상 위 오후 한때 과자 부스러기', '#1fb6c9'],
];

interface View {
  readonly root: HTMLDivElement;
  readonly slot: HTMLDivElement;
  readonly slotName: HTMLDivElement;
  readonly lap: HTMLDivElement;
  readonly place: HTMLDivElement;
  readonly tag: HTMLDivElement;
  readonly dash: HTMLDivElement;
  readonly gauge: HTMLDivElement;
  readonly pips: HTMLDivElement[];
  readonly speed: HTMLDivElement;
  readonly warn: HTMLDivElement;
  readonly wrong: HTMLDivElement;
  readonly calls: HTMLDivElement;
  readonly popups: HTMLDivElement;
  readonly done: HTMLDivElement;
  readonly closing: HTMLDivElement;
  shownPlace: number;
  popping: boolean;
}

interface Dots {
  readonly root: HTMLDivElement;
  readonly road: SVGPathElement[];
  readonly svg: SVGSVGElement;
  readonly dots: Map<number, SVGCircleElement>;
}

const NS = 'http://www.w3.org/2000/svg';

function svgNode<K extends keyof SVGElementTagNameMap>(tag: K, parent: Element, className = ''): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  if (className) node.setAttribute('class', className);
  parent.append(node);
  return node;
}

function mapBox(className: string, parent: HTMLElement): Dots {
  const root = el(`kh-map ${className}`, parent);
  const svgRoot = svgNode('svg', root);
  const road = [svgNode('path', svgRoot, 'kh-road-edge'), svgNode('path', svgRoot, 'kh-road')];
  return { root, svg: svgRoot, road, dots: new Map() };
}

function drawRoad(map: Dots, shape: ReturnType<typeof outline>): void {
  map.svg.setAttribute('viewBox', shape.viewBox);
  // Stroke widths follow the track's size, so every map has the same weight.
  map.svg.style.setProperty('--w', String(shape.size / 30));
  for (const path of map.road) path.setAttribute('d', shape.path);
}

type Screen = 'loading' | 'select' | 'race' | 'results';

export class KartHud {
  private readonly box: HTMLDivElement;
  private readonly screens: Record<Screen, HTMLDivElement>;
  private readonly hint: HTMLDivElement;
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  private readonly loadFill: HTMLDivElement;
  private readonly loadText: HTMLDivElement;

  private readonly selectTitle: HTMLDivElement;
  private readonly startIn: HTMLDivElement;
  private readonly driverRow: HTMLDivElement;
  private readonly trackRow: HTMLDivElement;
  private readonly panels = {} as Record<DriverKey, { root: HTMLDivElement; tabs: HTMLDivElement; face: (url: string | undefined) => void; signature: string }>;
  private readonly trackCards = {} as Record<TrackKey, HTMLDivElement>;

  private readonly viewRow: HTMLDivElement;
  private views = new Map<number, View>();
  private cast = '';
  private readonly map: Dots;
  private readonly board: HTMLDivElement;
  private readonly boardMap: Dots;
  private readonly standings: HTMLDivElement;
  private standingsSignature = '';
  private readonly lights: HTMLDivElement;
  private readonly lamps: HTMLDivElement[] = [];
  private readonly lightsText: HTMLDivElement;
  private track: readonly Point[] = [];

  private resultsCast = '';
  private resultsFace: [DriverKey, (url: string | undefined) => void] | null = null;

  constructor(
    root: HTMLElement,
    private readonly catalog: KartCatalog,
  ) {
    this.box = el('bh kh', root);
    this.screens = {
      loading: el('bh-screen bh-loading', this.box),
      select: el('bh-screen bh-select', this.box),
      race: el('bh-screen kh-race', this.box),
      results: el('bh-screen bh-results', this.box),
    };

    const loading = this.screens.loading;
    el('bh-logo', loading, '데스크 카트');
    el('kh-tape', loading);
    const bar = el('bh-load-bar', loading);
    this.loadFill = el('bh-load-fill', bar);
    this.loadText = el('bh-load-text', loading);

    const select = this.screens.select;
    this.selectTitle = el('bh-title', select);
    this.startIn = el('bh-start', select);
    this.driverRow = el('bh-panels', select);
    for (const key of FIGHTER_KEYS) {
      const column = el('bh-column', this.driverRow);
      column.dataset['key'] = key;
      const tabs = el('bh-tabs', column);
      const panel = el('bh-panel', column);
      const face = portrait(panel, key);
      el('bh-panel-name', panel, ROSTER[key].name);
      const stats = el('bh-stats', panel);
      const { bars } = catalog.drivers[key];
      for (const [label, value] of [
        ['속도', bars.speed],
        ['가속', bars.accel],
        ['드리프트', bars.drift],
      ] as const) {
        const line = el('bh-stat', stats);
        line.setAttribute('aria-label', `${label} ${value}/5`);
        el('bh-stat-label', line, label);
        for (let i = 0; i < 5; i++) setFlag(el('bh-block', line), 'data-on', i < value);
      }
      this.panels[key] = { root: column, tabs, face, signature: '' };
    }
    this.trackRow = el('kh-tracks', select);
    for (const key of TRACK_KEYS) {
      const spec = catalog.tracks[key];
      const card = el('kh-track', this.trackRow);
      card.dataset['key'] = key;
      const map = mapBox('kh-track-map', card);
      drawRoad(map, outline(spec.points));
      el('kh-track-name', card, spec.name);
      el('kh-track-blurb', card, spec.blurb);
      this.trackCards[key] = card;
    }
    const help = el('bh-help', select);
    for (const [who, how] of [
      ['휴대폰', '스틱이나 핸들로 고르고 버튼으로 결정'],
      ['키보드', '← → 고르기 · Z 결정 · X 취소'],
    ] as const) {
      const chip = el('bh-help-chip', help);
      el('bh-help-who', chip, who);
      el('bh-help-how', chip, how);
    }

    const race = this.screens.race;
    // Before the views, so that a player's notifications cover the map too.
    this.map = mapBox('kh-shared', race);
    this.viewRow = el('kh-views', race);
    this.board = el('kh-board', race);
    this.boardMap = mapBox('kh-board-map', this.board);
    this.standings = el('kh-standings', this.board);
    this.lights = el('kh-lights', race);
    const housing = el('kh-housing', this.lights);
    for (let i = 0; i < 3; i++) this.lamps.push(el('kh-lamp', housing));
    this.lightsText = el('kh-lights-text', this.lights);
    this.lights.hidden = true;

    this.hint = el('bh-hint', this.box);
    this.hint.hidden = true;
    this.show('loading');
  }

  private show(screen: Screen): void {
    if (this.box.dataset['screen'] === screen) return;
    this.box.dataset['screen'] = screen;
    for (const [name, node] of Object.entries(this.screens)) node.hidden = name !== screen;
    if (screen !== 'race') {
      this.lights.hidden = true;
      this.cast = '';
    }
  }

  /** Samples of the road's centre line, for the maps during the race. */
  setTrack(points: readonly Point[]): void {
    this.track = points;
    const shape = outline(points);
    drawRoad(this.map, shape);
    drawRoad(this.boardMap, shape);
  }

  showLoading(progress: number): void {
    this.show('loading');
    const done = Math.min(Math.max(progress, 0), 1);
    this.loadFill.style.transform = `scaleX(${done})`;
    setText(this.loadText, `트랙 까는 중 ${Math.round(done * 100)}%`);
  }

  showSelect(state: KartSelectState, seats: readonly SeatInfo[], portraits: Portraits): void {
    this.show('select');
    const picking = state.step === 'driver';
    const counting = state.startIn !== null;
    setText(this.selectTitle, picking ? '누가 운전할래?' : '어디서 달릴까?');
    setHidden(this.selectTitle, counting);
    setHidden(this.startIn, !counting);
    if (counting) setText(this.startIn, `곧 출발! ${Math.max(1, Math.ceil(state.startIn! / TICK_HZ))}`);
    setHidden(this.driverRow, !picking);
    setHidden(this.trackRow, picking);
    for (const key of TRACK_KEYS) setFlag(this.trackCards[key], 'data-picked', state.track === key);

    for (const key of FIGHTER_KEYS) {
      const panel = this.panels[key];
      panel.face(portraits[key]);
      const here = state.slots
        .filter((slot) => slot.cursor === key)
        .map((slot) => ({ slot, seat: seats.find((s) => s.id === slot.id) }));
      const signature = JSON.stringify(here.map(({ slot, seat }) => [slot.seat, slot.cpu, slot.ready, seat?.name, seat?.color, seat?.present]));
      if (signature === panel.signature) continue;
      panel.signature = signature;
      panel.tabs.replaceChildren();
      // Six karts can gather on one driver; past four the rows get thinner.
      setFlag(panel.tabs, 'data-crowded', here.length > 4);
      for (const { slot, seat } of here) {
        const tab = el('bh-tab', panel.tabs);
        tab.style.setProperty('--pc', seat?.color ?? '#cccccc');
        el('bh-tab-seat', tab, slot.cpu ? 'CPU' : `P${slot.seat + 1}`);
        const lost = seat !== undefined && !seat.present && !slot.cpu;
        el('bh-tab-name', tab, lost ? '연결 끊김' : slot.cpu ? '' : (seat?.name ?? ''));
        if (slot.ready) el('bh-tab-ready', tab, '준비 완료');
      }
      setFlag(panel.root, 'data-picked', here.length > 0);
    }
  }

  showRace(state: RaceState, people: readonly number[], seats: readonly SeatInfo[], portraits: Portraits): void {
    void portraits; // Nobody's face fits in a racing view.
    this.show('race');
    const cast = JSON.stringify([
      people,
      state.config.track,
      state.karts.map((k) => [k.id, k.seat, seats.find((s) => s.id === k.id)?.color]),
    ]);
    if (cast !== this.cast) this.buildViews(cast, state, people, seats);

    for (const [id, view] of this.views) {
      const kart = state.karts.find((k) => k.id === id);
      if (kart) this.patchView(view, kart, state, seats);
    }
    if (people.length < 3) this.moveDots(this.map, state);
    if (people.length === 3) this.patchBoard(state, seats);

    if (state.phase !== 'countdown' && this.lights.dataset['go'] === undefined) setHidden(this.lights, true);
  }

  private buildViews(cast: string, state: RaceState, people: readonly number[], seats: readonly SeatInfo[]): void {
    this.cast = cast;
    this.views = new Map();
    this.standingsSignature = '';
    this.viewRow.replaceChildren();
    const count = Math.min(people.length, 4);
    this.box.dataset['count'] = String(count);
    viewports(count).forEach((rect, i) => {
      const id = people[i];
      if (id === undefined) return;
      const root = el('kh-view', this.viewRow);
      Object.assign(root.style, { left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` });
      const seat = seats.find((s) => s.id === id);
      const kart = state.karts.find((k) => k.id === id);
      const inner = el('kh-inner', root);
      inner.style.setProperty('--pc', seat?.color ?? '#cccccc');

      const warn = el('kh-warn', inner);
      el('kh-warn-sign', warn, '!');
      el('kh-warn-text', warn, '뒤에 지우개!');
      const slot = el('kh-slot', inner);
      const slotName = el('kh-slot-name', inner);
      const lap = el('kh-lap', inner);
      const tag = el('kh-tag', inner, `P${(kart?.seat ?? i) + 1} ${seat?.name ?? ''}`);
      const place = el('kh-place', inner);
      const dash = el('kh-dash', inner);
      const boosters = el('kh-boosters', dash);
      boosters.setAttribute('aria-label', '부스터');
      const pips = [el('kh-pip', boosters), el('kh-pip', boosters)];
      const speed = el('kh-speed', dash);
      const gauge = el('kh-gauge-fill', el('kh-gauge', dash));
      const wrong = el('kh-wrong', inner);
      el('kh-wrong-sign', wrong);
      el('kh-wrong-text', wrong, '역주행!');
      wrong.hidden = true;
      const calls = el('kh-calls', inner);
      const popups = el('kh-popups', inner);
      const done = el('kh-done', inner);
      done.hidden = true;
      // Per view: the middle of the screen is where the views' corners meet.
      const closing = el('kh-closing', inner);
      closing.hidden = true;
      this.views.set(id, { root: inner, slot, slotName, lap, place, tag, dash, gauge, pips, speed, warn, wrong, calls, popups, done, closing, shownPlace: 0, popping: false });
    });
    // Dividers are strips of checkered tape.
    if (count > 1) el('kh-split kh-split-v', this.viewRow);
    if (count > 2) el('kh-split kh-split-h', this.viewRow);
    setHidden(this.map.root, count > 2 || this.track.length === 0);
    setHidden(this.board, count !== 3);
    for (const map of [this.map, this.boardMap]) {
      for (const dot of map.dots.values()) dot.remove();
      map.dots.clear();
      for (const kart of state.karts) {
        const dot = svgNode('circle', map.svg, 'kh-dot');
        dot.style.fill = seats.find((s) => s.id === kart.id)?.color ?? '#cccccc';
        if (people.includes(kart.id)) dot.setAttribute('data-person', '');
        map.dots.set(kart.id, dot);
      }
    }
  }

  private patchView(view: View, kart: Kart, state: RaceState, seats: readonly SeatInfo[]): void {
    const finished = kart.finishedAt !== null;
    // Alone and without end, the place says nothing: the running lap goes there.
    const alone = state.config.mode === 'practice';
    const laps = state.track.laps;
    const lap = alone ? Math.max(kart.lap + 1, 1) : Math.min(Math.max(kart.lap + 1, 1), laps);
    setText(view.lap, alone ? `${lap}바퀴째` : `${lap}/${laps} 바퀴`);
    setFlag(view.lap, 'data-final', !alone && lap === laps && laps > 1);
    setFlag(view.place, 'data-clock', alone);
    if (alone) setText(view.place, formatRaceTime(state.raceTick - kart.lapStartedAt));

    const lost = seats.find((s) => s.id === kart.id)?.present === false;
    setText(view.tag, `P${kart.seat + 1} ${lost ? '연결 끊김' : (seats.find((s) => s.id === kart.id)?.name ?? '')}`);

    if (!alone && kart.place !== view.shownPlace) {
      const first = view.shownPlace === 0;
      view.shownPlace = kart.place;
      setText(view.place, placeLabel(kart.place));
      view.place.dataset['place'] = String(Math.min(kart.place, 4));
      if (!first && !this.calm.matches) {
        view.place.animate([{ transform: 'scale(1.6) rotate(-10deg)' }, { transform: 'scale(0.9)' }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
      }
    }

    const item = kart.rolling > 0 ? ITEM_KEYS[Math.floor(kart.rolling / 5) % ITEM_KEYS.length]! : kart.item;
    if (view.slot.dataset['item'] !== (item ?? '')) {
      view.slot.dataset['item'] = item ?? '';
      // Constant markup from ICONS, never anything a player typed.
      view.slot.innerHTML = item ? ICONS[item].art : '';
    }
    setFlag(view.slot, 'data-rolling', kart.rolling > 0);
    setText(view.slotName, kart.rolling > 0 || !kart.item ? '' : ICONS[kart.item].name);

    const fill = Math.round(Math.min(Math.max(kart.gauge, 0), 1) * 100);
    if (view.gauge.dataset['fill'] !== String(fill)) {
      view.gauge.dataset['fill'] = String(fill);
      view.gauge.style.transform = `scaleX(${fill / 100})`;
    }
    const level = String(kart.drift === 0 ? 0 : kart.driftLevel);
    if (view.dash.dataset['level'] !== level) view.dash.dataset['level'] = level;
    view.pips.forEach((pip, i) => setFlag(pip, 'data-on', i < kart.boosters));
    setText(view.speed, String(shownSpeed(kart.speed)));
    setFlag(view.dash, 'data-boost', kart.boost > 0);

    setHidden(view.wrong, !kart.wrongWay || finished);
    for (const node of [view.dash, view.slot, view.slotName, view.place, view.lap]) setHidden(node, finished);
    setHidden(view.done, !finished);
    if (finished && !view.done.firstChild) {
      const place = el('kh-done-place', view.done, placeLabel(kart.place));
      place.dataset['place'] = String(Math.min(kart.place, 4));
      el('kh-done-flag', view.done, '도착!');
      el('kh-done-time', view.done, formatRaceTime(kart.finishedAt!));
    }

    const closing = state.closingIn !== null && state.phase === 'race' && !finished;
    setHidden(view.closing, !closing);
    if (closing) setText(view.closing, `곧 종료 ${Math.ceil(state.closingIn! / TICK_HZ)}`);

    if (kart.popup > 0 !== view.popping) {
      view.popping = kart.popup > 0;
      if (view.popping) this.pop(view.popups, kart.id + state.raceTick);
      else this.unpop(view.popups);
    }
  }

  private pop(layer: HTMLDivElement, seed: number): void {
    layer.replaceChildren();
    for (let i = 0; i < 4; i++) {
      const [app, body, color] = NOTICES[Math.abs(seed + i * 3) % NOTICES.length]!;
      const note = el('kh-note', layer);
      note.style.setProperty('--app', color);
      el('kh-note-icon', note, app.slice(0, 1));
      const text = el('kh-note-text', note);
      el('kh-note-app', text, `${app} · 지금`);
      el('kh-note-body', text, body);
      note.animate([{ translate: this.calm.matches ? '0 0' : '120% 0', opacity: 0 }, { translate: '0 0', opacity: 1 }], {
        duration: 260,
        delay: i * 110,
        easing: 'cubic-bezier(.2,1.4,.4,1)',
        fill: 'backwards',
      });
    }
  }

  private unpop(layer: HTMLDivElement): void {
    [...layer.children].forEach((note, i) => {
      note.animate([{ translate: '0 0' }, { translate: this.calm.matches ? '0 0' : '-130% 0', opacity: 0 }], {
        duration: 280,
        delay: i * 60,
        easing: 'ease-in',
        fill: 'forwards',
      }).onfinish = () => note.remove();
    });
  }

  private moveDots(map: Dots, state: RaceState): void {
    for (const kart of state.karts) {
      const dot = map.dots.get(kart.id);
      if (!dot) continue;
      const x = kart.x.toFixed(1);
      const z = kart.z.toFixed(1);
      if (dot.getAttribute('cx') !== x) dot.setAttribute('cx', x);
      if (dot.getAttribute('cy') !== z) dot.setAttribute('cy', z);
    }
  }

  /** With three players the fourth quarter is the map and the running order. */
  private patchBoard(state: RaceState, seats: readonly SeatInfo[]): void {
    this.moveDots(this.boardMap, state);
    const order = [...state.karts].sort((a, b) => a.place - b.place);
    const names = order.map((k) => [k.place, k.cpu ? ROSTER[k.key].name : (seats.find((s) => s.id === k.id)?.name ?? ''), seats.find((s) => s.id === k.id)?.color ?? '#cccccc'] as const);
    const signature = JSON.stringify(names);
    if (signature === this.standingsSignature) return;
    this.standingsSignature = signature;
    this.standings.replaceChildren();
    for (const [place, name, color] of names) {
      const row = el('kh-standing', this.standings);
      row.style.setProperty('--pc', color);
      el('kh-standing-place', row, placeLabel(place));
      el('kh-standing-name', row, name);
    }
  }

  onEvents(events: readonly RaceEvent[], state: RaceState): void {
    for (const event of events) {
      switch (event.kind) {
        case 'count':
          this.light(4 - event.value, String(event.value), false);
          break;
        case 'go':
          this.light(3, '출발!', true);
          break;
        case 'rocketStart':
          this.call(event.id, '로켓 스타트!', 'sun');
          break;
        case 'boost':
          if (event.from === 'booster' || event.from === 'cola') this.call(event.id, '부스터!', 'sun');
          break;
        case 'lap': {
          const best = state.karts.find((k) => k.id === event.id)?.bestLap;
          const record = best !== undefined && best !== null && event.ticks <= best;
          if (event.final) this.call(event.id, '마지막 바퀴!', 'red');
          this.lapTime(event.id, formatRaceTime(event.ticks), record);
          break;
        }
        case 'hit':
          this.call(event.id, event.with === 'eraser' ? '지우개 명중!' : '젤리에 미끌!', 'red');
          break;
        case 'blocked':
          this.call(event.id, '방울이 막았다!', 'blue');
          break;
        case 'fall':
          this.call(event.id, '떨어졌다!', 'red');
          break;
        case 'warned':
          this.views.get(event.id)?.warn.animate(
            [{ opacity: 1 }, { opacity: 0.25, offset: 0.12 }, { opacity: 1, offset: 0.25 }, { opacity: 0.25, offset: 0.37 }, { opacity: 1, offset: 0.5 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }],
            { duration: 1800 },
          );
          break;
        default:
          break;
      }
    }
  }

  private light(lit: number, text: string, go: boolean): void {
    this.lights.getAnimations().forEach((a) => a.cancel());
    this.lights.hidden = false;
    this.lamps.forEach((lamp, i) => {
      setFlag(lamp, 'data-on', i < lit);
      setFlag(lamp, 'data-go', go);
    });
    this.lightsText.textContent = text;
    if (!go) {
      delete this.lights.dataset['go'];
      return;
    }
    this.lights.dataset['go'] = '';
    this.lights.animate([{ opacity: 1 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }], { duration: 1200, fill: 'forwards' }).onfinish = () => {
      this.lights.hidden = true;
      delete this.lights.dataset['go'];
    };
  }

  /** A word slammed onto one player's view. */
  private call(id: number, text: string, tone: 'sun' | 'red' | 'blue'): void {
    const view = this.views.get(id);
    if (!view) return;
    view.calls.querySelector('.kh-call')?.remove();
    const word = el(`kh-call kh-call-${tone}`, view.calls, text);
    const rest = 'scale(1) rotate(-4deg)';
    word.animate(
      [
        { transform: this.calm.matches ? rest : 'scale(2.2) rotate(-12deg)', opacity: 0 },
        { transform: rest, opacity: 1, offset: 0.18 },
        { transform: rest, opacity: 1, offset: 0.8 },
        { transform: rest, opacity: 0 },
      ],
      { duration: 1100, easing: 'ease-out', fill: 'forwards' },
    ).onfinish = () => word.remove();
  }

  private lapTime(id: number, time: string, record: boolean): void {
    const view = this.views.get(id);
    if (!view) return;
    view.calls.querySelector('.kh-laptime')?.remove();
    const sign = el('kh-laptime', view.calls, time);
    if (record) el('kh-record', sign, '최고 기록');
    sign.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], {
      duration: 2400,
      fill: 'forwards',
    }).onfinish = () => sign.remove();
  }

  showResults(state: RaceState, seats: readonly SeatInfo[], portraits: Portraits): void {
    this.show('results');
    const order = [...state.karts].sort((a, b) => a.place - b.place || a.seat - b.seat);
    const cast = JSON.stringify(order.map((k) => [k.id, k.key, k.place, k.finishedAt, k.bestLap, seats.find((s) => s.id === k.id)?.name]));
    if (cast !== this.resultsCast) this.buildResults(cast, order, seats);
    if (this.resultsFace) this.resultsFace[1](portraits[this.resultsFace[0]]);
  }

  private buildResults(cast: string, order: readonly Kart[], seats: readonly SeatInfo[]): void {
    this.resultsCast = cast;
    this.resultsFace = null;
    const screen = this.screens.results;
    screen.replaceChildren();
    const winner = order[0];
    if (!winner) return;
    const nameOf = (k: Kart): string => (k.cpu ? ROSTER[k.key].name : (seats.find((s) => s.id === k.id)?.name ?? ROSTER[k.key].name));
    const colorOf = (k: Kart): string => seats.find((s) => s.id === k.id)?.color ?? '#cccccc';
    const who = (k: Kart): string => `${k.cpu ? 'CPU' : `P${k.seat + 1}`} · ${ROSTER[k.key].name}`;

    const main = el('bh-result-main', screen);
    const hero = el('bh-winner', main);
    hero.style.setProperty('--pc', colorOf(winner));
    el('bh-winner-flag', hero, '우승!');
    this.resultsFace = [winner.key, portrait(hero, winner.key)];
    el('bh-winner-name', hero, nameOf(winner));
    el('bh-winner-sub', hero, who(winner));
    el('kh-tape', hero);

    const table = el('bh-board', main);
    setFlag(table, 'data-crowded', order.length > 4);
    for (const kart of order) {
      const row = el('bh-row', table);
      row.style.setProperty('--pc', colorOf(kart));
      el('bh-place', row, placeLabel(kart.place));
      const name = el('bh-who', row);
      el('bh-who-name', name, nameOf(kart));
      el('bh-who-sub', name, who(kart));
      for (const [label, value] of [
        ['기록', kart.finishedAt === null ? '완주 못 함' : formatRaceTime(kart.finishedAt)],
        ['최고 랩', kart.bestLap === null ? '—' : formatRaceTime(kart.bestLap)],
      ] as const) {
        const cell = el('bh-cell', row);
        el('bh-cell-value', cell, value);
        el('bh-cell-label', cell, label);
      }
    }
    el('bh-again', screen, '아이템 버튼: 다시 하기 · HOME: 로비로');
  }

  setHint(text: string | null): void {
    setHidden(this.hint, text === null);
    setText(this.hint, text ?? '');
  }

  destroy(): void {
    this.box.remove();
  }
}
