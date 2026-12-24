import './hud.css';
import { el, setFlag, setHidden, setText, type Portraits } from '../brawl/hud.js';
import { ROSTER } from '../brawl/roster.js';
import { FIGHTER_KEYS, type FighterKey } from '../brawl/types.js';
import { GAME_KEYS, type PartyGameKey } from './types.js';

/** What only Desk Party puts on the screen: the pick, the intro, the points. */

export const GAMES_INFO: Readonly<Record<PartyGameKey, { name: string; how: string; keys: string }>> = {
  tiles: { name: '과자 바닥', how: '밟은 과자는 곧 부서진다. 끝까지 남아라!', keys: '스틱 이동 · A 점프 · B 밀치기' },
  bomb: { name: '폭탄 돌리기', how: '부딪히면 떠넘긴다. 터질 때 들고 있으면 아웃', keys: '스틱 도망 · A 점프 · B 달려들기' },
  sumo: { name: '찰흙 씨름', how: '밀어서 떨어뜨려. 바닥이 점점 좁아진다', keys: '스틱 이동 · B나 휘두르기로 밀치기' },
  coins: { name: '동전 비', how: '제일 많이 주워. 부딪히면 흘린다', keys: '스틱 이동 · A 점프 · B 밀치기' },
  rope: { name: '자 돌리기', how: '노란 자는 점프! 빨간 연필은 뛰지 마', keys: 'A 점프 · B 밀치기' },
  paint: { name: '바닥 칠하기', how: '밟으면 내 색. 제일 넓게 칠해라', keys: '스틱 이동 · B 밀치기' },
};

const INK = '#24140f';
const svg = (body: string): string => `<svg viewBox="0 0 100 100" stroke="${INK}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;
const hex = (x: number, y: number, color: string): string =>
  `<path fill="${color}" d="M${x} ${y - 17}l15 9v17l-15 9-15-9v-17z"/>`;

const ICONS: Readonly<Record<PartyGameKey, string>> = {
  tiles: svg(hex(32, 32, '#f4bd6b') + hex(65, 32, '#e9a85b') + `<g transform="rotate(18 50 74)">${hex(50, 72, '#ff6a4d')}</g>`),
  bomb: svg(`<circle cx="44" cy="60" r="30" fill="#2b2945"/><rect x="50" y="22" width="18" height="14" rx="3" fill="#ffc61a" transform="rotate(35 59 29)"/><path fill="none" d="M66 24q8-16 20-6"/><path fill="#ff8a2b" d="M87 8l3 9 9 2-9 5-2 9-5-8-9-1 8-6z"/><path stroke="#fff" fill="none" d="M27 52q3-10 12-13"/>`),
  sumo: svg(`<ellipse cx="50" cy="66" rx="42" ry="22" fill="#b9754a"/><ellipse cx="50" cy="56" rx="42" ry="22" fill="#d9a066"/><ellipse cx="50" cy="56" rx="30" ry="15" fill="none" stroke="#fff4dc"/><circle cx="38" cy="38" r="13" fill="#ff4757"/><circle cx="64" cy="36" r="13" fill="#18dcff"/>`),
  coins: svg(`<circle cx="36" cy="66" r="24" fill="#ffc61a"/><circle cx="68" cy="42" r="20" fill="#e8eef5"/><circle cx="36" cy="66" r="12" fill="none"/><path fill="none" d="M62 8v12M76 6v12M30 20v14"/>`),
  rope: svg(`<rect x="4" y="54" width="92" height="17" rx="3" fill="#ffd24a" transform="rotate(-9 50 62)"/><path fill="none" d="M22 66v-7M36 64v-7M50 62v-7M64 59v-7M78 57v-7"/><circle cx="50" cy="26" r="13" fill="#2ed573"/><path fill="none" d="M20 26q4 10 0 18M80 22q-4 10 0 18"/>`),
  paint: svg(`<rect x="10" y="10" width="38" height="38" rx="7" fill="#ff4757"/><rect x="52" y="10" width="38" height="38" rx="7" fill="#f6f1e6"/><rect x="10" y="52" width="38" height="38" rx="7" fill="#3742fa"/><rect x="52" y="52" width="38" height="38" rx="7" fill="#2ed573"/>`),
};

export interface PickInfo {
  readonly key: FighterKey;
  readonly label: string;
  readonly color: string;
  readonly ready: boolean;
}

export interface Line {
  readonly id: number;
  readonly key: FighterKey;
  readonly name: string;
  readonly color: string;
  /** Total before this round, and after it. */
  readonly before: number;
  readonly total: number;
  readonly gain: number;
}

interface LineView {
  readonly root: HTMLElement;
  readonly total: HTMLElement;
  readonly line: Line;
}

/** Seconds the points take to count up, and when the order changes. */
const COUNT_FROM = 0.5;
const COUNT_FOR = 0.9;
const SORT_AT = 1.7;

export class PartyHud {
  private readonly root: HTMLElement;
  private cast = '';
  private lines: LineView[] = [];

  constructor(private readonly box: HTMLElement) {
    box.classList.add('pt-tb');
    this.root = el('pt', box);
  }

  private show(cast: string): boolean {
    if (cast === this.cast) return false;
    this.cast = cast;
    setFlag(this.box, 'data-corner', !cast.startsWith('select'));
    this.lines = [];
    this.root.replaceChildren();
    return true;
  }

  clear(): void {
    this.show('');
  }

  select(picks: readonly PickInfo[], portraits: Portraits, game: PartyGameKey | null): void {
    const cast = `select:${game ?? ''}:${picks.map((p) => `${p.key}${p.label}${p.ready}`).join()}:${Object.keys(portraits).length}`;
    if (!this.show(cast)) return;
    const strip = el('pt-select', this.root);
    for (const key of FIGHTER_KEYS) {
      const pick = picks.find((p) => p.key === key);
      const card = el('pt-pick pt-panel', strip);
      if (pick) {
        card.style.setProperty('--pc', pick.color);
        el('pt-mark', card, pick.ready ? `${pick.label} 준비!` : pick.label);
        setFlag(card, 'data-taken', true);
      } else setFlag(card, 'data-free', true);
      const face = document.createElement('img');
      face.src = portraits[key] ?? '';
      face.alt = ROSTER[key].name;
      card.append(face);
      el('', card, ROSTER[key].name);
    }
    if (game === null) return;
    const games = el('pt-games', this.root);
    for (const key of GAME_KEYS) {
      const chip = el('pt-game pt-panel', games);
      chip.innerHTML = ICONS[key];
      el('', chip, GAMES_INFO[key].name);
      setFlag(chip, 'data-on', key === game);
    }
  }

  intro(key: PartyGameKey, kicker: string): void {
    if (!this.show(`intro:${key}:${kicker}`)) return;
    const card = el('pt-intro pt-panel', this.root);
    el('pt-kicker', card, kicker);
    const icon = el('pt-icon', card);
    icon.innerHTML = ICONS[key];
    el('pt-name', card, GAMES_INFO[key].name);
    el('pt-how', card, GAMES_INFO[key].how);
    el('pt-how', card, GAMES_INFO[key].keys);
    el('pt-skip', card, 'A를 누르면 바로 시작');
  }

  private board(parent: HTMLElement, title: string, lines: readonly Line[], portraits: Portraits, step: number): void {
    const board = el('pt-board pt-panel', parent);
    el('pt-board-title', board, title);
    const list = el('pt-lines', board);
    list.style.setProperty('--count', String(lines.length));
    list.style.setProperty('--step', String(step));
    this.lines = [...lines]
      .sort((a, b) => b.before - a.before || a.id - b.id)
      .map((line, i) => {
        const root = el('pt-line', list);
        root.style.setProperty('--pc', line.color);
        root.style.translate = `0 calc(var(--u) * ${i * step})`;
        const face = document.createElement('img');
        face.src = portraits[line.key] ?? '';
        face.alt = ROSTER[line.key].name;
        root.append(face);
        el('pt-who', root, line.name);
        el('pt-gain', root, line.gain > 0 ? `+${line.gain}` : '');
        return { root, total: el('pt-total', root, String(line.before)), line };
      });
  }

  /** `seconds` since the round was decided: the points count up, then re-sort. */
  scores(title: string, lines: readonly Line[], portraits: Portraits, seconds: number): void {
    if (this.show(`scores:${title}`)) this.board(el('pt-final', this.root), title, lines, portraits, 6.2);
    const t = Math.min(1, Math.max(0, (seconds - COUNT_FROM) / COUNT_FOR));
    for (const { total, line } of this.lines) setText(total, `${Math.round(line.before + (line.total - line.before) * t)}`);
    if (seconds < SORT_AT) return;
    [...this.lines]
      .sort((a, b) => b.line.total - a.line.total || a.line.id - b.line.id)
      .forEach((view, i) => {
        view.root.style.translate = `0 calc(var(--u) * ${i * 6.2})`;
        setFlag(view.root, 'data-first', i === 0);
      });
  }

  final(winner: string, lines: readonly Line[], portraits: Portraits, locked: boolean): void {
    if (this.show(`final:${winner}`)) {
      el('pt-winner pt-panel', this.root, winner);
      const side = el('pt-final', this.root);
      // Handed over already in order; nothing counts up here.
      this.board(side, '최종 순위', lines.map((line, i) => ({ ...line, before: lines.length - i })), portraits, 6.6);
      this.lines.forEach((view, i) => {
        view.root.style.translate = `0 calc(var(--u) * ${i * 6.6})`;
        setText(view.total, `${view.line.total}점`);
        setFlag(view.root, 'data-first', i === 0);
        view.root.querySelector('.pt-gain')!.textContent = '';
      });
      el('pt-again pt-panel', this.root, '한 번 더: A   ·   로비: HOME');
    }
    setHidden(this.root.querySelector<HTMLElement>('.pt-again')!, locked);
  }
}
