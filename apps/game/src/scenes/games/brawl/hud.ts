/**
 * The brawl's 2D layer: everything on screen that is not the 3D desk.
 *
 * DOM rather than canvas so text is crisp at any resolution. It reads the state
 * and never writes it. `showFight` runs every frame, so every screen is built
 * once for its cast and afterwards only patched.
 */
import './hud.css';
import { ROSTER } from './roster.js';
import {
  FIGHTER_KEYS,
  TICK_HZ,
  type BrawlEvent,
  type BrawlState,
  type Fighter,
  type FighterKey,
  type SeatInfo,
  type SelectState,
} from './types.js';

export type Portraits = Partial<Record<FighterKey, string>>;

const RAMP: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 255, 255, 255],
  [40, 255, 224, 138],
  [70, 255, 176, 0],
  [110, 255, 106, 0],
  [150, 216, 18, 31],
  [200, 150, 0, 31],
];

/** White through amber to deep red as the percent climbs. */
export function damageColor(damage: number): string {
  let lo = RAMP[0]!;
  let hi = RAMP[RAMP.length - 1]!;
  const d = Math.min(Math.max(damage, lo[0]), hi[0]);
  for (let i = 1; i < RAMP.length; i++) {
    if (d <= RAMP[i]![0]) {
      lo = RAMP[i - 1]!;
      hi = RAMP[i]!;
      break;
    }
  }
  const t = (d - lo[0]) / (hi[0] - lo[0]);
  const mix = (c: 1 | 2 | 3): number => Math.round(lo[c] + (hi[c] - lo[c]) * t);
  return `rgb(${mix(1)}, ${mix(2)}, ${mix(3)})`;
}

/** Rounds up, so the clock reads 0:00 only once time is really gone. */
export function formatTime(ticks: number): string {
  const seconds = Math.max(0, Math.ceil(ticks / TICK_HZ));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function koText(by: string | null, victim: string): string {
  return by === null ? `${victim} 추락!` : `${by} → ${victim} KO`;
}

/** Winner first. An undecided place (0) goes last, ties keep seat order. */
export function orderByPlace<T extends { readonly place: number; readonly seat: number }>(
  fighters: readonly T[],
): T[] {
  const rank = (f: T): number => (f.place > 0 ? f.place : Number.MAX_SAFE_INTEGER);
  return [...fighters].sort((a, b) => rank(a) - rank(b) || a.seat - b.seat);
}

export function playerLabel(seat: number, cpu: boolean): string {
  return cpu ? 'CPU' : `P${seat + 1}`;
}

export function el(className: string, parent?: HTMLElement, text?: string): HTMLDivElement {
  const node = document.createElement('div');
  node.className = className;
  if (text !== undefined) node.textContent = text;
  parent?.append(node);
  return node;
}

export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

// Assigning `hidden` rewrites the attribute even when nothing changes.
export function setHidden(node: HTMLElement, hidden: boolean): void {
  if (node.hidden !== hidden) node.hidden = hidden;
}

export function setFlag(node: HTMLElement, name: string, on: boolean): void {
  if (node.hasAttribute(name) !== on) node.toggleAttribute(name, on);
}

/** A portrait that shows the fighter's initial until (unless) its picture arrives. */
export function portrait(parent: HTMLElement, key: FighterKey): (url: string | undefined) => void {
  const box = el('bh-portrait', parent);
  el('bh-initial', box, ROSTER[key].name.slice(0, 1));
  const img = document.createElement('img');
  img.alt = '';
  img.hidden = true;
  box.append(img);
  return (url) => {
    if (!url || img.getAttribute('src') === url) return;
    img.src = url;
    img.hidden = false;
    setFlag(box, 'data-loaded', true);
  };
}

interface Card {
  readonly root: HTMLDivElement;
  readonly body: HTMLDivElement;
  readonly name: HTMLDivElement;
  readonly damage: HTMLDivElement;
  readonly number: HTMLSpanElement;
  readonly pips: HTMLDivElement[];
  readonly status: HTMLDivElement;
  readonly face: (url: string | undefined) => void;
  shown: number;
}

interface Panel {
  readonly root: HTMLDivElement;
  readonly tabs: HTMLDivElement;
  readonly face: (url: string | undefined) => void;
  signature: string;
}

type Screen = 'loading' | 'select' | 'fight' | 'results';

export class BrawlHud {
  private readonly box: HTMLDivElement;
  private readonly screens: Record<Screen, HTMLDivElement>;
  private readonly calls: HTMLDivElement;
  private readonly feed: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  private readonly loadFill: HTMLDivElement;
  private readonly loadText: HTMLDivElement;

  private readonly selectTitle: HTMLDivElement;
  private readonly startIn: HTMLDivElement;
  private readonly panels: Record<FighterKey, Panel>;

  private readonly timer: HTMLDivElement;
  private readonly cardRow: HTMLDivElement;
  private readonly practice: HTMLDivElement;
  private readonly practiceValues: HTMLElement[] = [];
  private cards = new Map<number, Card>();
  private cast = '';

  private resultsCast = '';
  private resultsFaces: Array<[FighterKey, (url: string | undefined) => void]> = [];

  constructor(root: HTMLElement) {
    this.box = el('bh', root);
    this.screens = {
      loading: el('bh-screen bh-loading', this.box),
      select: el('bh-screen bh-select', this.box),
      fight: el('bh-screen bh-fight', this.box),
      results: el('bh-screen bh-results', this.box),
    };

    const loading = this.screens.loading;
    el('bh-logo', loading, '데스크 브롤');
    const bar = el('bh-load-bar', loading);
    this.loadFill = el('bh-load-fill', bar);
    this.loadText = el('bh-load-text', loading);

    const select = this.screens.select;
    this.selectTitle = el('bh-title', select);
    // Takes the title's place, so it covers nobody's pick.
    this.startIn = el('bh-start', select);
    const row = el('bh-panels', select);
    const panels = {} as Record<FighterKey, Panel>;
    for (const key of FIGHTER_KEYS) {
      const spec = ROSTER[key];
      const column = el('bh-column', row);
      column.dataset['key'] = key;
      const tabs = el('bh-tabs', column);
      const panel = el('bh-panel', column);
      const face = portrait(panel, key);
      el('bh-panel-name', panel, spec.name);
      el('bh-blurb', panel, spec.blurb);
      const stats = el('bh-stats', panel);
      for (const [label, value] of [
        ['속도', spec.bars.speed],
        ['힘', spec.bars.power],
        ['무게', spec.bars.weight],
      ] as const) {
        const line = el('bh-stat', stats);
        line.setAttribute('aria-label', `${label} ${value}/5`);
        el('bh-stat-label', line, label);
        for (let i = 0; i < 5; i++) setFlag(el('bh-block', line), 'data-on', i < value);
      }
      panels[key] = { root: column, tabs, face, signature: '' };
    }
    this.panels = panels;
    const help = el('bh-help', select);
    // Nothing tells the HUD who holds a phone and who the keyboard, so both show.
    for (const [who, how] of [
      ['휴대폰', '스틱으로 고르고 공격 버튼으로 결정'],
      ['키보드', '← → 고르기 · Z 결정 · X 취소'],
    ] as const) {
      const chip = el('bh-help-chip', help);
      el('bh-help-who', chip, who);
      el('bh-help-how', chip, how);
    }

    const fight = this.screens.fight;
    this.timer = el('bh-timer', fight);
    this.timer.setAttribute('role', 'timer');
    this.cardRow = el('bh-cards', fight);
    this.practice = el('bh-practice', fight);
    el('bh-practice-title', this.practice, '연습');
    for (const label of ['준 피해', '날린 속도', '모으기', '휘두르기']) {
      const line = el('bh-practice-line', this.practice);
      el('bh-practice-label', line, label);
      this.practiceValues.push(el('bh-practice-value', line, '—'));
    }
    setHidden(this.practice, true);

    this.feed = el('bh-feed', this.box);
    this.calls = el('bh-calls', this.box);
    this.calls.setAttribute('aria-live', 'assertive');
    this.hint = el('bh-hint', this.box);
    setHidden(this.hint, true);
    this.show('loading');
  }

  private show(screen: Screen): void {
    if (this.box.dataset['screen'] === screen) return;
    this.box.dataset['screen'] = screen;
    for (const [name, node] of Object.entries(this.screens)) node.hidden = name !== screen;
    // "게임 끝!" outlives the fight only until the results cover it.
    if (screen !== 'fight') {
      this.calls.replaceChildren();
      this.feed.replaceChildren();
      setHidden(this.practice, true);
    }
  }

  showLoading(progress: number): void {
    this.show('loading');
    const done = Math.min(Math.max(progress, 0), 1);
    this.loadFill.style.transform = `scaleX(${done})`;
    setText(this.loadText, `장난감 꺼내는 중 ${Math.round(done * 100)}%`);
  }

  showSelect(state: SelectState, seats: readonly SeatInfo[], portraits: Portraits): void {
    this.show('select');
    setText(
      this.selectTitle,
      state.mode === 'practice' ? '연습 상대 고르기' : state.mode === 'solo' ? '혼자서 도전!' : '누가 나갈래?',
    );

    for (const key of FIGHTER_KEYS) {
      const panel = this.panels[key];
      panel.face(portraits[key]);
      const here = state.slots
        .filter((slot) => slot.cursor === key)
        .map((slot) => ({ slot, seat: seats.find((s) => s.id === slot.id) }));
      const signature = JSON.stringify(
        here.map(({ slot, seat }) => [slot.seat, slot.cpu, slot.ready, seat?.name, seat?.color, seat?.present]),
      );
      if (signature === panel.signature) continue;
      panel.signature = signature;
      panel.tabs.replaceChildren();
      for (const { slot, seat } of here) {
        const tab = el('bh-tab', panel.tabs);
        tab.style.setProperty('--pc', seat?.color ?? '#cccccc');
        setFlag(tab, 'data-ready', slot.ready);
        el('bh-tab-seat', tab, playerLabel(slot.seat, slot.cpu));
        const lost = seat !== undefined && !seat.present && !slot.cpu;
        el('bh-tab-name', tab, lost ? '연결 끊김' : slot.cpu ? '' : (seat?.name ?? ''));
        if (slot.ready) el('bh-tab-ready', tab, '준비 완료');
      }
      setFlag(panel.root, 'data-picked', here.length > 0);
    }

    const counting = state.startIn !== null;
    setHidden(this.startIn, !counting);
    setHidden(this.selectTitle, counting);
    if (counting) setText(this.startIn, `곧 시작! ${Math.max(1, Math.ceil(state.startIn! / TICK_HZ))}`);
  }

  showFight(state: BrawlState, seats: readonly SeatInfo[], portraits: Portraits): void {
    this.show('fight');
    const practice = state.config.mode === 'practice';
    const cast = JSON.stringify([
      practice,
      state.config.stocks,
      state.fighters.map((f) => [f.id, f.seat, f.key, f.cpu, seats.find((s) => s.id === f.id)?.color]),
    ]);
    if (cast !== this.cast) this.buildCards(cast, state, seats);

    setHidden(this.timer, practice);
    if (!practice) {
      setText(this.timer, formatTime(state.timeLeft));
      setFlag(this.timer, 'data-urgent', state.phase === 'fight' && state.timeLeft <= 10 * TICK_HZ);
    }
    if (!practice) setHidden(this.practice, true);

    for (const fighter of state.fighters) {
      const card = this.cards.get(fighter.id);
      if (!card) continue;
      const seat = seats.find((s) => s.id === fighter.id);
      card.face(portraits[fighter.key]);
      setText(card.name, fighter.cpu ? ROSTER[fighter.key].name : (seat?.name ?? ROSTER[fighter.key].name));

      const damage = Math.floor(fighter.damage);
      if (damage !== card.shown) {
        card.shown = damage;
        setText(card.number, String(damage));
        card.damage.style.setProperty('--heat', damageColor(damage));
        setFlag(card.damage, 'data-hot', damage >= 130);
        setFlag(card.damage, 'data-long', damage >= 100);
      }
      card.pips.forEach((pip, i) => setFlag(pip, 'data-lost', i >= fighter.stocks));

      const out = !practice && fighter.stocks <= 0;
      const lost = !fighter.cpu && seat !== undefined && !seat.present;
      setFlag(card.root, 'data-out', out);
      setFlag(card.root, 'data-lost', lost);
      setHidden(card.status, !out && !lost);
      setText(card.status, lost ? '연결 끊김' : out ? '탈락' : '');
    }
  }

  private buildCards(cast: string, state: BrawlState, seats: readonly SeatInfo[]): void {
    this.cast = cast;
    this.cards = new Map();
    this.cardRow.replaceChildren();
    for (const fighter of [...state.fighters].sort((a, b) => a.seat - b.seat)) {
      const root = el('bh-card', this.cardRow);
      root.style.setProperty('--pc', seats.find((s) => s.id === fighter.id)?.color ?? '#cccccc');
      const body = el('bh-card-body', root);
      const face = portrait(body, fighter.key);
      const head = el('bh-card-head', body);
      el('bh-card-seat', head, playerLabel(fighter.seat, fighter.cpu));
      const name = el('bh-card-name', head);
      const damage = el('bh-damage', body);
      const number = document.createElement('span');
      damage.append(number);
      const percent = document.createElement('small');
      percent.textContent = '%';
      damage.append(percent);
      const stocks = el('bh-stocks', body);
      const pips: HTMLDivElement[] = [];
      if (state.config.mode !== 'practice') {
        stocks.setAttribute('aria-label', '남은 목숨');
        for (let i = 0; i < state.config.stocks; i++) pips.push(el('bh-pip', stocks));
      }
      const status = el('bh-status', root);
      setHidden(status, true);
      this.cards.set(fighter.id, { root, body, name, damage, number, pips, status, face, shown: -1 });
    }
  }

  onEvents(events: readonly BrawlEvent[], state: BrawlState): void {
    for (const event of events) {
      switch (event.kind) {
        case 'count':
          this.call(String(event.value), 'count', 850);
          break;
        case 'go':
          this.call('시작!', 'go', 900);
          break;
        case 'hit':
          this.bump(event.id, event.weight);
          break;
        case 'shieldBreak':
          this.bump(event.id, 0.6);
          break;
        case 'ko':
          this.knockOut(event.id, event.by, state);
          break;
        case 'finish':
          this.calls.replaceChildren();
          this.call('게임 끝!', 'finish', null);
          break;
        default:
          break;
      }
    }
  }

  /** A word slammed onto the screen. `ms` null stays until the screen changes. */
  private call(text: string, kind: 'count' | 'go' | 'finish' | 'ko', ms: number | null): void {
    const word = el(`bh-call bh-call-${kind}`, this.calls, text);
    const from = this.calm.matches ? 'scale(1)' : 'scale(2.8) rotate(-14deg)';
    const rest = 'scale(1) rotate(-4deg)';
    const frames: Keyframe[] = [
      { transform: from, opacity: 0 },
      { transform: 'scale(0.9) rotate(-3deg)', opacity: 1, offset: ms === null ? 0.6 : 0.16 },
      { transform: rest, opacity: 1, offset: ms === null ? 0.8 : 0.24 },
    ];
    if (ms === null) frames.push({ transform: rest, opacity: 1 });
    else {
      frames.push(
        { transform: rest, opacity: 1, offset: 0.8 },
        { transform: this.calm.matches ? rest : 'scale(1.3) rotate(-4deg)', opacity: 0 },
      );
    }
    const animation = word.animate(frames, { duration: ms ?? 400, easing: 'ease-out', fill: 'forwards' });
    if (ms !== null) animation.onfinish = () => word.remove();
  }

  private bump(id: number, weight: number): void {
    const card = this.cards.get(id);
    if (!card) return;
    const w = Math.min(Math.max(weight, 0), 1);
    card.damage.animate(
      [{ transform: `scale(${1.2 + w * 0.6})`, filter: 'brightness(1.6)' }, { transform: 'scale(1)', filter: 'none' }],
      { duration: 180 + w * 220, easing: 'cubic-bezier(.2,1.6,.4,1)' },
    );
    if (this.calm.matches) return;
    const reach = 0.6 + w * 2.4;
    const at = (x: number, y: number, turn: number): Keyframe => ({
      transform: `translate(calc(var(--u) * ${x * reach}), calc(var(--u) * ${y * reach})) rotate(${turn * reach}deg)`,
    });
    card.body.animate([at(0, 0, 0), at(-1, 0.3, -1.4), at(0.9, -0.5, 1.2), at(-0.6, -0.2, -0.8), at(0.3, 0.2, 0.4), at(0, 0, 0)], {
      duration: 200 + w * 260,
    });
  }

  private knockOut(id: number, by: number | null, state: BrawlState): void {
    const victim = state.fighters.find((f) => f.id === id);
    if (!victim) return;
    const attacker: Fighter | undefined = state.fighters.find((f) => f.id === by);
    this.call('KO!', 'ko', 1100);
    const line = el(
      'bh-ko-line',
      this.feed,
      koText(attacker ? playerLabel(attacker.seat, attacker.cpu) : null, ROSTER[victim.key].name),
    );
    line.style.setProperty('--pc', this.colorOf(attacker?.id ?? id));
    line.animate(
      [
        { transform: this.calm.matches ? 'none' : 'translateX(60vw) skewX(-20deg)' },
        { transform: 'none', offset: 0.1 },
        { transform: 'none', opacity: 1, offset: 0.9 },
        { transform: 'none', opacity: 0 },
      ],
      { duration: 2400, easing: 'ease-out', fill: 'forwards' },
    ).onfinish = () => line.remove();
    this.bump(id, 1);
  }

  private colorOf(id: number): string {
    return this.cards.get(id)?.root.style.getPropertyValue('--pc') || '#cccccc';
  }

  showResults(state: BrawlState, seats: readonly SeatInfo[], portraits: Portraits): void {
    this.show('results');
    const order = orderByPlace(state.fighters);
    const cast = JSON.stringify(
      order.map((f) => [f.id, f.key, f.place, f.kos, f.falls, f.damageDealt, seats.find((s) => s.id === f.id)?.name]),
    );
    if (cast !== this.resultsCast) this.buildResults(cast, order, seats);
    for (const [key, face] of this.resultsFaces) face(portraits[key]);
  }

  private buildResults(cast: string, order: readonly Fighter[], seats: readonly SeatInfo[]): void {
    this.resultsCast = cast;
    this.resultsFaces = [];
    const screen = this.screens.results;
    screen.replaceChildren();
    const winner = order[0];
    if (!winner) return;
    const draw = order.filter((f) => f.place === 1).length > 1;
    const nameOf = (f: Fighter): string =>
      f.cpu ? ROSTER[f.key].name : (seats.find((s) => s.id === f.id)?.name ?? ROSTER[f.key].name);
    const colorOf = (f: Fighter): string => seats.find((s) => s.id === f.id)?.color ?? '#cccccc';

    const main = el('bh-result-main', screen);
    const hero = el('bh-winner', main);
    hero.style.setProperty('--pc', colorOf(winner));
    el('bh-winner-flag', hero, draw ? '무승부!' : '우승!');
    const face = portrait(hero, winner.key);
    this.resultsFaces.push([winner.key, face]);
    el('bh-winner-name', hero, draw ? '승부를 못 냈다' : nameOf(winner));
    el('bh-winner-sub', hero, `${playerLabel(winner.seat, winner.cpu)} · ${ROSTER[winner.key].name}`);

    const table = el('bh-board', main);
    for (const fighter of order) {
      const row = el('bh-row', table);
      row.style.setProperty('--pc', colorOf(fighter));
      el('bh-place', row, fighter.place > 0 ? `${fighter.place}등` : '—');
      const who = el('bh-who', row);
      el('bh-who-name', who, nameOf(fighter));
      el('bh-who-sub', who, `${playerLabel(fighter.seat, fighter.cpu)} · ${ROSTER[fighter.key].name}`);
      for (const [label, value] of [
        ['KO', fighter.kos],
        ['추락', fighter.falls],
        ['준 피해', Math.round(fighter.damageDealt)],
      ] as const) {
        const cell = el('bh-cell', row);
        el('bh-cell-value', cell, String(value));
        el('bh-cell-label', cell, label);
      }
    }
    el('bh-again', screen, '공격 버튼: 다시 하기 · HOME: 로비로');
  }

  showPractice(info: { lastDamage: number; lastLaunch: number; charge: number; swing: number | null }): void {
    setHidden(this.practice, this.box.dataset['screen'] !== 'fight');
    const values = [
      `${Math.round(info.lastDamage)}%`,
      `${info.lastLaunch.toFixed(1)} m/s`,
      `${Math.round(info.charge * 100)}%`,
      info.swing === null ? '—' : `${Math.round(info.swing * 100)}%`,
    ];
    this.practiceValues.forEach((node, i) => setText(node, values[i]!));
  }

  setHint(text: string | null): void {
    setHidden(this.hint, text === null);
    setText(this.hint, text ?? '');
  }

  destroy(): void {
    this.box.remove();
  }
}
