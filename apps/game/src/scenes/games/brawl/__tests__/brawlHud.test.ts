import { describe, expect, it } from 'vitest';
import { MUSIC_STEPS, TEMPO_BPM, midiToFrequency, musicStep } from '../audio.js';
import { damageColor, formatTime, koText, orderByPlace, playerLabel } from '../hud.js';
import { TICK_HZ } from '../types.js';

describe('damage colour', () => {
  it('runs from white through amber to deep red and stays there', () => {
    expect(damageColor(0)).toBe('rgb(255, 255, 255)');
    expect(damageColor(70)).toBe('rgb(255, 176, 0)');
    expect(damageColor(200)).toBe('rgb(150, 0, 31)');
    expect(damageColor(999)).toBe(damageColor(200));
    expect(damageColor(-5)).toBe(damageColor(0));
  });

  it('interpolates between stops', () => {
    expect(damageColor(20)).toBe('rgb(255, 240, 197)');
  });
});

describe('match clock', () => {
  it('rounds up so zero means zero', () => {
    expect(formatTime(120 * TICK_HZ)).toBe('2:00');
    expect(formatTime(9 * TICK_HZ + 1)).toBe('0:10');
    expect(formatTime(1)).toBe('0:01');
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(-30)).toBe('0:00');
  });
});

describe('labels', () => {
  it('names the attacker when there is one', () => {
    expect(koText('P1', '모찌')).toBe('P1 → 모찌 KO');
    expect(koText(null, '모찌')).toBe('모찌 추락!');
  });

  it('counts seats from one and calls a computer CPU', () => {
    expect(playerLabel(0, false)).toBe('P1');
    expect(playerLabel(3, true)).toBe('CPU');
  });
});

describe('result order', () => {
  it('puts the winner first and the undecided last, ties by seat', () => {
    const order = orderByPlace([
      { seat: 0, place: 0 },
      { seat: 3, place: 2 },
      { seat: 1, place: 2 },
      { seat: 2, place: 1 },
    ]);
    expect(order.map((f) => f.seat)).toEqual([2, 1, 3, 0]);
  });
});

describe('music', () => {
  it('turns notes into frequencies', () => {
    expect(midiToFrequency(69)).toBe(440);
    expect(midiToFrequency(81)).toBe(880);
    expect(musicStep(0).lead).toBeCloseTo(659.26, 1);
    expect(musicStep(0).bass).toBeCloseTo(130.81, 1);
  });

  it('loops, rests between eighths and stays in the asked tempo', () => {
    expect(musicStep(MUSIC_STEPS)).toEqual(musicStep(0));
    expect(musicStep(1)).toEqual({ lead: null, bass: null });
    expect(TEMPO_BPM).toBeGreaterThanOrEqual(100);
    expect(TEMPO_BPM).toBeLessThanOrEqual(130);
  });
});
