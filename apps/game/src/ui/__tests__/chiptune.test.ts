import { describe, expect, it } from 'vitest';
import { SONGS } from '../../scenes/games/brawl/songs.js';
import { SONGS as TABLE_SONGS } from '../../scenes/games/table/songs.js';
import { STEPS_PER_BAR, chordNotes, compileSong, noteToMidi, type Song } from '../chiptune.js';
import { midiToFrequency } from '../synth.js';

const bars = (song: Song): number => compileSong(song).length / STEPS_PER_BAR;

describe('notes and chords', () => {
  it('reads names into MIDI and Hz', () => {
    expect(noteToMidi('A4')).toBe(69);
    expect(noteToMidi('C4')).toBe(60);
    expect(noteToMidi('Bb3')).toBe(58);
    expect(midiToFrequency(81)).toBe(880);
    expect(() => noteToMidi('H2')).toThrow();
  });

  it('builds triads and sevenths', () => {
    expect(chordNotes('C')).toEqual([60, 64, 67]);
    expect(chordNotes('Am')).toEqual([57, 60, 64]);
    expect(chordNotes('G7')).toEqual([55, 59, 62, 65]);
  });
});

describe('the songs', () => {
  it.each(Object.entries({ ...SONGS, ...TABLE_SONGS }))('%s has whole bars and playable notes', (_, song) => {
    // compileSong throws on a bar of the wrong length, a bad name or a missing section.
    for (const note of compileSong(song).flat()) {
      if (note.midi) {
        expect(note.midi).toBeGreaterThanOrEqual(36);
        expect(note.midi).toBeLessThanOrEqual(90);
      }
    }
    expect(bars(song) % 8).toBe(0);
    for (const section of Object.values(song.sections)) expect(section.length % 8).toBe(0);
  });

  it('keeps the battle long enough not to grate, and the rush faster and higher', () => {
    expect(bars(SONGS.battle)).toBeGreaterThanOrEqual(32);
    expect(SONGS.rush.bpm).toBeGreaterThan(SONGS.battle.bpm);
    const first = (song: Song) => compileSong(song).flat().find((n) => n.part === 'lead')!.midi;
    expect(first(SONGS.rush)).toBe(first(SONGS.battle) + 2);
  });
});
