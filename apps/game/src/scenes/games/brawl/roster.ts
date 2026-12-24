import type { FighterKey, FighterSpec, Stage } from './types.js';

/**
 * The four toys, and the desk they fight on.
 *
 * One set of controls for everybody: what differs is how a body moves and how
 * hard it hits, which a player feels in the first ten seconds and never has to
 * look up. The numbers are tuned by playing, not derived.
 */
export const ROSTER: Readonly<Record<FighterKey, FighterSpec>> = {
  bolt: {
    key: 'bolt',
    name: '볼트',
    blurb: '전구 머리 복서. 모자란 데가 없다',
    bars: { speed: 3, power: 3, weight: 3 },
    weight: 100,
    runSpeed: 7.6,
    airSpeed: 6.4,
    jumpSpeed: 13.4,
    fall: 1,
    width: 0.9,
    height: 1.7,
    power: 1,
    reach: 1.05,
  },
  mochi: {
    key: 'mochi',
    name: '모찌',
    blurb: '찹쌀떡 곰. 무겁고, 맞으면 아프다',
    bars: { speed: 1, power: 5, weight: 5 },
    weight: 128,
    runSpeed: 5.8,
    airSpeed: 5.4,
    jumpSpeed: 12.4,
    fall: 1.06,
    width: 1.25,
    height: 1.75,
    power: 1.2,
    reach: 1.1,
  },
  pepper: {
    key: 'pepper',
    name: '페퍼',
    blurb: '고추 닌자. 제일 빠르고 제일 잘 날아간다',
    bars: { speed: 5, power: 2, weight: 1 },
    weight: 80,
    runSpeed: 9.6,
    airSpeed: 7.8,
    jumpSpeed: 14.2,
    fall: 1.12,
    width: 0.8,
    height: 1.65,
    power: 0.86,
    reach: 0.95,
  },
  anchor: {
    key: 'anchor',
    name: '앵커',
    blurb: '꼬마 잠수부. 둥실둥실 떠서 버틴다',
    bars: { speed: 2, power: 4, weight: 4 },
    weight: 112,
    runSpeed: 6.6,
    airSpeed: 6.8,
    jumpSpeed: 12.2,
    fall: 0.78,
    width: 1,
    height: 1.7,
    power: 1.08,
    reach: 1.15,
  },
};

/** A phone lying on a stack of books, with three notifications hovering over it. */
export const DESK: Stage = {
  platforms: [
    { x: 0, y: 0, width: 15, solid: true },
    { x: -4.3, y: 2.5, width: 3.4, solid: false },
    { x: 4.3, y: 2.5, width: 3.4, solid: false },
    { x: 0, y: 4.9, width: 3.6, solid: false },
  ],
  blast: { left: -15.5, right: 15.5, top: 13, bottom: -8 },
};
