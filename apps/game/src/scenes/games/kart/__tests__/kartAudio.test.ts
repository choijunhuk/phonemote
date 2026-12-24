import { describe, expect, it } from 'vitest';
import { STEPS_PER_BAR, compileSong } from '../../../../ui/chiptune.js';
import { enginePitch, panFor } from '../audio.js';
import { SONGS } from '../songs.js';

describe('kart songs', () => {
  it.each(Object.entries(SONGS))('%s has whole eight-bar phrases and playable notes', (_, song) => {
    // compileSong throws on a bar of the wrong length, a bad name or a missing section.
    const steps = compileSong(song);
    expect((steps.length / STEPS_PER_BAR) % 8).toBe(0);
    for (const note of steps.flat()) {
      if (!note.midi) continue;
      expect(note.midi).toBeGreaterThanOrEqual(36);
      expect(note.midi).toBeLessThanOrEqual(92);
    }
  });

  it('runs the two tracks at their tempos and hurries the last lap', () => {
    expect(SONGS.desk.bpm).toBe(150);
    expect(SONGS.night.bpm).toBe(140);
    expect(SONGS.deskFinal.bpm).toBeGreaterThan(SONGS.desk.bpm);
    expect(compileSong(SONGS.deskFinal)).toHaveLength(compileSong(SONGS.desk).length);
  });
});

describe('engines', () => {
  it('rises with speed either way, and with a boost', () => {
    expect(enginePitch(20, false)).toBeGreaterThan(enginePitch(5, false));
    expect(enginePitch(-5, false)).toBe(enginePitch(5, false));
    expect(enginePitch(20, true)).toBeGreaterThan(enginePitch(20, false));
  });

  it('sits each player on their side of the screen', () => {
    expect(panFor(0, 1)).toBe(0);
    expect(panFor(0, 2)).toBeLessThan(0);
    expect(panFor(1, 4)).toBeGreaterThan(0);
  });
});
