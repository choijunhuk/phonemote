import './lobby.css';
import { playersLabel, type GameDefinition } from '../../games.js';
import { el, setFlag, setHidden, setText } from '../games/brawl/hud.js';

/**
 * The menu: a poster to join with, a wall of game boxes, and the names under
 * the toys. Plain DOM, there from the first frame; the desk behind it arrives
 * when it has loaded, and the menu works without it.
 */

const ART = import.meta.glob<string>('./art/*.jpg', { query: '?url', import: 'default', eager: true });

export interface MenuItem {
  readonly game: GameDefinition;
  /** Index of the chosen mode. */
  readonly mode: number;
}

export interface Named {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  readonly toy: string;
  readonly present: boolean;
}

interface Tile {
  readonly root: HTMLButtonElement;
  readonly mode: HTMLDivElement;
}

export interface MenuEvents {
  readonly onPick: (index: number) => void;
  readonly onMode: (mode: number) => void;
  readonly onStart: () => void;
}

export class LobbyHud {
  readonly box: HTMLDivElement;
  /** Behind everything: where the 3D goes. */
  readonly stage: HTMLDivElement;
  private readonly code: HTMLDivElement;
  private readonly qr: HTMLImageElement;
  private readonly address: HTMLDivElement;
  private readonly tiles: Tile[];
  private readonly title: HTMLDivElement;
  private readonly modes: HTMLDivElement;
  private readonly detail: HTMLDivElement;
  private readonly why: HTMLSpanElement;
  private readonly blurb: HTMLElement;
  private readonly start: HTMLButtonElement;
  private readonly names: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly cursors = new Map<number, HTMLDivElement>();
  private readonly plates = new Map<number, HTMLDivElement>();
  private shownModes = '';

  constructor(
    parent: HTMLElement,
    games: readonly GameDefinition[],
    columns: number,
    joinHint: string,
    private readonly events: MenuEvents,
  ) {
    this.box = el('lb', parent);
    this.stage = el('lb-stage', this.box);

    const poster = el('lb-poster', this.box);
    el('lb-logo', poster, 'PhoneMote');
    const frame = el('lb-qr', poster);
    this.qr = document.createElement('img');
    this.qr.alt = '참가 QR 코드';
    this.qr.hidden = true;
    frame.append(this.qr);
    el('lb-join', poster, joinHint);
    this.code = el('lb-code', poster, '연결 중…');
    this.address = el('lb-address', poster);

    const menu = el('lb-menu', this.box);
    const grid = el('lb-grid', menu);
    grid.style.setProperty('--columns', String(columns));
    this.tiles = games.map((game, index) => {
      const root = button('lb-tile', grid, () => {
        if (root.hasAttribute('data-on')) this.events.onStart();
        else this.events.onPick(index);
      });
      const art = el('lb-art', root);
      const url = ART[`./art/${game.key}.jpg`];
      if (url) {
        const image = document.createElement('img');
        image.src = url;
        image.alt = '';
        art.append(image);
      } else el('lb-art-letter', art, game.name.slice(0, 1));
      const text = el('lb-tile-text', root);
      el('lb-tile-name', text, game.name);
      const foot = el('lb-tile-foot', text);
      el('lb-tile-players', foot, playersLabel(game));
      return { root, mode: el('lb-tile-mode', foot) };
    });

    const strip = el('lb-strip', menu);
    this.title = el('lb-title', strip);
    this.modes = el('lb-modes', strip);
    this.detail = el('lb-detail', strip);
    this.why = document.createElement('span');
    this.blurb = document.createElement('b');
    this.detail.append(this.why, this.blurb);
    this.start = button('lb-start', strip, () => this.events.onStart());
    this.start.textContent = '시작';

    this.names = el('lb-names', this.box);
    this.hint = el('lb-hint', this.box);
  }

  setRoom(code: string | null, address: string): void {
    setText(this.code, code ?? '연결 중…');
    setFlag(this.code, 'data-off', code === null);
    setText(this.address, address);
  }

  setQr(dataUrl: string): void {
    this.qr.src = dataUrl;
    this.qr.hidden = false;
  }

  /** `why` is what the chosen mode is, or what it still needs. */
  showMenu(items: readonly MenuItem[], selected: number, present: number, why: string): void {
    items.forEach(({ game, mode }, index) => {
      const tile = this.tiles[index];
      const chosen = game.modes[mode];
      if (!tile || !chosen) return;
      setFlag(tile.root, 'data-on', index === selected);
      setFlag(tile.root, 'data-closed', !fits(chosen, present));
      setText(tile.mode, chosen.title);
    });
    const item = items[selected];
    if (!item) return;
    const { game } = item;
    setText(this.title, game.name);
    const signature = `${game.key}:${item.mode}:${present}`;
    if (signature !== this.shownModes) {
      this.shownModes = signature;
      this.modes.replaceChildren();
      game.modes.forEach((mode, index) => {
        const pill = button('lb-mode', this.modes, () => this.events.onMode(index));
        pill.textContent = mode.title;
        setFlag(pill, 'data-on', index === item.mode);
        // Greyed rather than gone: a mode that vanishes when a phone drops
        // reads as the app breaking.
        setFlag(pill, 'data-closed', !fits(mode, present));
      });
    }
    const mode = game.modes[item.mode];
    const closed = mode !== undefined && !fits(mode, present);
    setText(this.why, why);
    setText(this.blurb, game.blurb);
    setFlag(this.detail, 'data-closed', closed);
    setFlag(this.start, 'data-closed', closed);
  }

  /** Shake the line that says why not. */
  refuse(): void {
    this.detail.getAnimations().forEach((animation) => animation.cancel());
    this.detail.animate(
      [{ translate: '0' }, { translate: '-1.2vh' }, { translate: '1.2vh' }, { translate: '-0.6vh' }, { translate: '0' }],
      { duration: 320 },
    );
  }

  showNames(people: readonly Named[], at: (id: number) => { x: number; y: number }): void {
    for (const [id, plate] of this.plates) {
      if (people.some((person) => person.id === id)) continue;
      plate.remove();
      this.plates.delete(id);
    }
    for (const person of people) {
      let plate = this.plates.get(person.id);
      if (!plate) {
        plate = el('lb-name', this.names);
        el('lb-name-who', plate);
        el('lb-name-toy', plate);
        this.plates.set(person.id, plate);
      }
      const [who, toy] = plate.children as unknown as [HTMLElement, HTMLElement];
      setText(who, person.name);
      setText(toy, person.present ? person.toy : '연결 끊김');
      setFlag(plate, 'data-away', !person.present);
      const spot = at(person.id);
      plate.style.setProperty('--pc', person.color);
      plate.style.left = `${(spot.x * 100).toFixed(2)}%`;
      plate.style.top = `${(spot.y * 100).toFixed(2)}%`;
    }
  }

  setHint(text: string): void {
    setText(this.hint, text);
  }

  /** Where a phone points, 0..1; null when it is not pointing at anything. */
  point(id: number, color: string, at: { x: number; y: number } | null): void {
    let cursor = this.cursors.get(id);
    if (!cursor) {
      if (!at) return;
      cursor = el('lb-cursor', this.box);
      this.cursors.set(id, cursor);
    }
    setHidden(cursor, at === null);
    if (!at) return;
    cursor.style.setProperty('--pc', color);
    cursor.style.left = `${at.x * 100}%`;
    cursor.style.top = `${at.y * 100}%`;
  }

  /** The tile whose middle is nearest to a spot on the screen. */
  nearest(at: { x: number; y: number }): number {
    const screen = this.box.getBoundingClientRect();
    const x = screen.left + at.x * screen.width;
    const y = screen.top + at.y * screen.height;
    let best = 0;
    let distance = Infinity;
    this.tiles.forEach(({ root }, index) => {
      const tile = root.getBoundingClientRect();
      const away = Math.hypot(tile.left + tile.width / 2 - x, tile.top + tile.height / 2 - y);
      if (away >= distance) return;
      distance = away;
      best = index;
    });
    return best;
  }

  dispose(): void {
    this.box.remove();
  }
}

function fits(mode: { readonly minPlayers: number; readonly maxPlayers: number }, present: number): boolean {
  return present >= mode.minPlayers && present <= mode.maxPlayers;
}

/** For a mouse. Never takes the keyboard's focus: Enter and the arrows are the menu's. */
function button(className: string, parent: HTMLElement, onClick: () => void): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.tabIndex = -1;
  node.addEventListener('mousedown', (event) => event.preventDefault());
  node.addEventListener('click', onClick);
  parent.append(node);
  return node;
}
