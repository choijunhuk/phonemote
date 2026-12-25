import './board.css';
import { el, portrait, setFlag, setHidden, setText, type Portraits } from './hud.js';
import { ROSTER } from './roster.js';
import { FIGHTER_KEYS, type FighterKey, type SeatInfo, type SelectSlot } from './types.js';

/**
 * Choosing a toy, for the brawl and the race: the whole box on top, and under
 * it one card per seat with what that seat has its hand on.
 */

export interface BoardOptions {
  /** Cards along the bottom; seats without anybody say `empty`. */
  readonly seats: number;
  readonly empty: string;
  readonly label: (slot: SelectSlot) => string;
  readonly bars: (key: FighterKey) => ReadonlyArray<readonly [string, number]>;
  readonly blurb?: (key: FighterKey) => string;
}

interface Toy {
  readonly root: HTMLDivElement;
  readonly tags: HTMLDivElement;
  readonly face: (url: string | undefined) => void;
  signature: string;
}

interface Card {
  readonly root: HTMLDivElement;
  signature: string;
  face: ((url: string | undefined) => void) | null;
}

export class SelectBoard {
  readonly root: HTMLDivElement;
  private readonly toys = {} as Record<FighterKey, Toy>;
  private readonly cards: Card[] = [];
  private readonly cardRow: HTMLDivElement;

  constructor(
    parent: HTMLElement,
    private readonly options: BoardOptions,
  ) {
    this.root = el('bs', parent);
    const box = el('bs-box', this.root);
    for (const key of FIGHTER_KEYS) {
      const root = el('bs-toy', box);
      root.dataset['key'] = key;
      const face = portrait(root, key);
      el('bs-toy-name', root, ROSTER[key].name);
      this.toys[key] = { root, face, tags: el('bs-tags', root), signature: '' };
    }
    this.cardRow = el('bs-cards', this.root);
  }

  show(slots: readonly SelectSlot[], seats: readonly SeatInfo[], portraits: Portraits, count = this.options.seats): void {
    for (const key of FIGHTER_KEYS) {
      const toy = this.toys[key];
      toy.face(portraits[key]);
      const here = slots.filter((slot) => slot.cursor === key);
      const signature = here.map((slot) => `${slot.id}${slot.ready}${seats.find((s) => s.id === slot.id)?.color}`).join();
      if (signature === toy.signature) continue;
      toy.signature = signature;
      toy.tags.replaceChildren();
      for (const slot of here) {
        const tag = el('bs-tag', toy.tags, this.options.label(slot));
        tag.style.setProperty('--pc', seats.find((s) => s.id === slot.id)?.color ?? '#cccccc');
        setFlag(tag, 'data-ready', slot.ready);
      }
      const first = here.find((slot) => slot.ready) ?? here[0];
      toy.root.style.setProperty('--pc', seats.find((s) => s.id === first?.id)?.color ?? '#cccccc');
      setFlag(toy.root, 'data-picked', here.length > 0);
      setFlag(toy.root, 'data-ready', here.some((slot) => slot.ready));
    }

    while (this.cards.length < count) this.cards.push({ root: el('bs-card', this.cardRow), signature: '', face: null });
    this.cards.forEach((card, seat) => {
      setHidden(card.root, seat >= count);
      if (seat < count) this.showCard(card, slots.find((slot) => slot.seat === seat), seats, portraits);
    });
  }

  private showCard(card: Card, slot: SelectSlot | undefined, seats: readonly SeatInfo[], portraits: Portraits): void {
    const { options } = this;
    const who = slot && seats.find((s) => s.id === slot.id);
    const signature = slot ? `${slot.id}${slot.cursor}${slot.ready}${who?.name}${who?.color}${who?.present}` : 'empty';
    if (signature !== card.signature) {
      card.signature = signature;
      card.root.replaceChildren();
      card.face = null;
      setFlag(card.root, 'data-empty', !slot);
      setFlag(card.root, 'data-ready', slot?.ready ?? false);
      if (!slot) {
        delete card.root.dataset['key'];
        el('bs-empty', card.root, options.empty);
        return;
      }
      card.root.dataset['key'] = slot.cursor;
      card.root.style.setProperty('--pc', who?.color ?? '#cccccc');
      const head = el('bs-head', card.root);
      el('bs-seat', head, options.label(slot));
      const lost = who !== undefined && !who.present && !slot.cpu;
      el('bs-who', head, lost ? '연결 끊김' : slot.cpu ? '컴퓨터' : (who?.name ?? ''));
      const body = el('bs-body', card.root);
      card.face = portrait(body, slot.cursor);
      const text = el('bs-text', body);
      el('bs-name', text, ROSTER[slot.cursor].name);
      if (options.blurb) el('bs-blurb', text, options.blurb(slot.cursor));
      for (const [label, value] of options.bars(slot.cursor)) {
        const line = el('bs-stat', text);
        line.setAttribute('aria-label', `${label} ${value}/5`);
        el('bs-stat-label', line, label);
        for (let i = 0; i < 5; i++) setFlag(el('bs-block', line), 'data-on', i < value);
      }
      if (slot.ready) setText(el('bs-stamp', card.root), '준비 완료');
    }
    if (slot) card.face?.(portraits[slot.cursor]);
  }
}
