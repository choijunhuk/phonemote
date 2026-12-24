import type { TrackKey } from '../types.js';

/** What makes the same desk an afternoon or an all-nighter. */
export interface Theme {
  readonly key: TrackKey;
  readonly sky: { readonly top: string; readonly horizon: string; readonly below: string };
  /** Out-of-focus lights in the room: how many, how strong, and their colours. */
  readonly bokeh: { readonly amount: number; readonly strength: number; readonly colors: readonly [string, string, string] };
  readonly fog: { readonly color: string; readonly near: number; readonly far: number };
  readonly sun: { readonly color: string; readonly strength: number; readonly from: readonly [number, number, number] };
  readonly fill: { readonly sky: string; readonly ground: string; readonly strength: number };
  readonly environment: number;
  readonly desk: { readonly wood: string; readonly grain: string; readonly edge: string };
  readonly road: { readonly base: string; readonly speck: string; readonly line: string; readonly kerb: readonly [string, string] };
  readonly slab: string;
  /** Rails by day are pencils, by night neon tubes. */
  readonly neon: boolean;
  readonly rail: readonly string[];
  /** Colours the clutter is painted in. */
  readonly clutter: readonly string[];
  readonly exposure: number;
}

export const THEMES: Readonly<Record<TrackKey, Theme>> = {
  desk: {
    key: 'desk',
    sky: { top: '#6cc4ff', horizon: '#ffe0b0', below: '#d99a62' },
    bokeh: { amount: 0.16, strength: 0.5, colors: ['#ffffff', '#ffe2a8', '#bfe9ff'] },
    fog: { color: '#ffdcae', near: 170, far: 560 },
    sun: { color: '#ffecc6', strength: 3.1, from: [60, 95, 45] },
    fill: { sky: '#bfe4ff', ground: '#c98a55', strength: 0.85 },
    environment: 0.3,
    desk: { wood: '#d59a63', grain: '#b87a47', edge: '#a4673a' },
    road: { base: '#3f5375', speck: '#54698e', line: '#fff6e0', kerb: ['#f23a2f', '#fff6e0'] },
    slab: '#f0dfc2',
    neon: false,
    rail: ['#ffc21f', '#ff6b4a', '#3fb6ff', '#48c774'],
    clutter: ['#ff6b4a', '#3fa9f5', '#ffc21f', '#48c774', '#a06bff', '#ff8fc0', '#fff4dc'],
    exposure: 0.98,
  },
  night: {
    key: 'night',
    sky: { top: '#0b1030', horizon: '#3a2a6b', below: '#120d26' },
    bokeh: { amount: 0.26, strength: 1.15, colors: ['#ffb14a', '#5fd0ff', '#ff5fa8'] },
    fog: { color: '#271d4f', near: 80, far: 420 },
    sun: { color: '#ffd29a', strength: 1.9, from: [-40, 90, 50] },
    fill: { sky: '#6f7cff', ground: '#3a1f55', strength: 1.15 },
    environment: 0.22,
    desk: { wood: '#4a3353', grain: '#38264a', edge: '#241733' },
    road: { base: '#23264a', speck: '#30346a', line: '#ffe27a', kerb: ['#ff4fa3', '#2b2f5c'] },
    slab: '#3a3568',
    neon: true,
    rail: ['#ff4fa3', '#38e1ff', '#ffd23f', '#8b6bff'],
    clutter: ['#e8574a', '#3f7fe0', '#e6a92e', '#3fa76a', '#8757e0', '#e273a8', '#cfc4e8'],
    exposure: 1.15,
  },
};
