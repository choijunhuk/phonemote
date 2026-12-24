/** The table games' tunes. Original; the data format is in ui/chiptune.ts. */
import type { Bar, Song } from '../../../ui/chiptune.js';
import { SONGS as BRAWL } from '../brawl/songs.js';

type Groove = Omit<Bar, 'chord' | 'lead'>;

function section(groove: Groove, chords: string, leads: readonly string[], fill?: Partial<Groove>): Bar[] {
  return chords.split(' ').map((chord, i) => ({
    ...groove,
    ...(i === leads.length - 1 ? fill : undefined),
    chord,
    lead: leads[i]!,
  }));
}

const stroll: Groove = {
  bass: '0...5...8...5...',
  comp: '..x..x....x..x..',
  kick: 'x.......x.......',
  snare: '....x.......x..x',
  hat: 'x..xx..xx..xx..x',
};

/** The lobby: somebody whistling while they tidy the desk. */
const lobby: Song = {
  bpm: 104,
  lead: 'triangle',
  sections: {
    a: section(stroll, 'G Em C D G Em Am D', [
      'D5 - G5 - B5 . A5 G5',
      'E5 - - . G5 . E5 .',
      'C5 . E5 . G5 - E5 C5',
      'D5 - - - . . F#5 G5',
      'D5 - G5 - B5 . D6 B5',
      'G5 - - . E5 . D5 .',
      'C5 . E5 . A5 - G5 E5',
      'F#5 - D5 - A4 - . .',
    ], { snare: '....x...x...x.xx' }),
    b: section(stroll, 'C Bm Am G C Bm Am D', [
      'E5 . G5 . C6 - B5 G5',
      'F#5 - D5 . B4 - - .',
      'C5 . E5 . A5 - G5 E5',
      'D5 - B4 . G4 - - .',
      'E5 . G5 . C6 - D6 C6',
      'B5 - F#5 . D5 - F#5 .',
      'E5 - A5 - G5 - E5 -',
      'F#5 - A5 - C6 - A5 F#5',
    ], { snare: '....x.x.x.x.xxxx' }),
  },
  order: ['a', 'a', 'b'],
};

const march: Groove = {
  bass: '0..00..05..55..5',
  comp: '....x..x....x..x',
  kick: 'x...x...x...x...',
  snare: '....x.......x...',
  hat: '..x...x...x...x.',
};

/** Bowling, tennis, the ski run: a crowd clapping along. */
const sport: Song = {
  bpm: 126,
  lead: 'square',
  sections: {
    a: section(march, 'D G D A D G A D', [
      'F#5 . F#5 G5 A5 - F#5 .',
      'B5 - A5 G5 . D5 G5 .',
      'F#5 . F#5 G5 A5 - D6 .',
      'C#6 - A5 - E5 - . .',
      'F#5 . F#5 G5 A5 - F#5 .',
      'B5 - D6 B5 . G5 B5 .',
      'A5 . G5 . E5 . C#5 .',
      'D5 - - - . . A4 C#5',
    ], { snare: '....x..x..x.x.xx' }),
    b: section(march, 'Bm F#m G D Em A D A7', [
      'D5 - F#5 . B5 - A5 F#5',
      'C#5 - F#5 . A5 - - .',
      'B4 . D5 . G5 - F#5 D5',
      'A4 - D5 . F#5 - - .',
      'E5 . G5 . B5 - A5 G5',
      'C#5 . E5 . A5 - G5 E5',
      'F#5 - A5 - D6 - A5 -',
      'G5 . E5 . C#5 . E5 G5',
    ], { snare: '....x...x.x.xxxx' }),
  },
  order: ['a', 'b'],
};

const hush: Groove = {
  bass: '0.......5.......',
  comp: '....x.......x...',
  kick: 'x...............',
  snare: '................',
  hat: '....x.......x...',
};

/** Archery, golf, the shared table: room to hold your breath. */
const focus: Song = {
  bpm: 84,
  lead: 'sine',
  sections: {
    a: section(hush, 'Am F C G Am F G C', [
      'E5 - - - C5 - D5 -',
      'A4 - - - . . C5 -',
      'E5 - - - G5 - E5 -',
      'D5 - - - - - . .',
      'E5 - - - A5 - G5 -',
      'F5 - - - C5 - . .',
      'D5 - - - B4 - D5 -',
      'C5 - - - - - . .',
    ]),
    b: section(hush, 'F C Dm Am F C G G', [
      'A5 - - - G5 - F5 -',
      'E5 - - - C5 - . .',
      'F5 - - - E5 - D5 -',
      'C5 - - - A4 - . .',
      'A5 - - - C6 - A5 -',
      'G5 - - - E5 - . .',
      'D5 - - - G5 - F5 -',
      'D5 - - - B4 - . .',
    ], { hat: 'x.x.x.x.x.x.x.x.' }),
  },
  order: ['a', 'b'],
};

const scramble: Groove = {
  bass: '0.0.5.5.0.0.8.8.',
  comp: '..x...x...x...x.',
  kick: 'x...x...x...x..x',
  snare: '....x.......x...',
  hat: '..xx..xx..xx..xx',
};

/** Ten toys, one desk, thirty seconds. */
const party: Song = {
  bpm: 148,
  lead: 'square',
  sections: {
    a: section(scramble, 'C C F G C Am F G', [
      'G5 . E5 G5 . C6 . G5',
      'E5 . C5 E5 . G5 . .',
      'A5 . F5 A5 . C6 . A5',
      'B5 . G5 . D5 . G5 B5',
      'C6 . G5 E5 . G5 . C6',
      'E6 . C6 A5 . C6 . .',
      'A5 A5 . F5 C6 . A5 .',
      'G5 . B5 . D6 . B5 G5',
    ], { snare: '....x...x.x.x.xx' }),
    b: section(scramble, 'Am Em F C Dm Am G G7', [
      'A5 . A5 C6 . B5 A5 .',
      'G5 . E5 . B4 . E5 G5',
      'A5 . F5 . C5 . F5 A5',
      'G5 - E5 . C5 - . .',
      'F5 . D5 F5 . A5 . F5',
      'E5 . C5 E5 . A5 . .',
      'D5 G5 B5 . D5 G5 B5 .',
      'F5 . D5 . B4 . G5 B5',
    ], { snare: 'x.x.x.x.xxxxxxxx' }),
  },
  order: ['a', 'b', 'a'],
};

export const SONGS = { lobby, sport, focus, party, partyLast: { ...party, transpose: 2, bpm: 164 }, results: BRAWL.results } as const;
export type TableSong = keyof typeof SONGS;
