/** The race's tunes. Original; the data format is in ui/chiptune.ts. */
import type { Bar, Song } from '../../../ui/chiptune.js';

export type KartSong = 'select' | 'desk' | 'night' | 'final' | 'results';

type Groove = Omit<Bar, 'chord' | 'lead'>;

function section(groove: Groove, chords: string, leads: readonly string[], fill?: Partial<Groove>): Bar[] {
  return chords.split(' ').map((chord, i) => ({ ...groove, ...(i === leads.length - 1 ? fill : undefined), chord, lead: leads[i]! }));
}

const idle: Groove = {
  bass: '0...5...0...5...',
  comp: '..x...x...x...x.',
  kick: 'x.......x.......',
  snare: '....x.......x...',
  hat: 'x.x.x.x.x.x.x.x.',
};

/* A grid-side shuffle: short questions, longer answers. */
const select: Song = {
  bpm: 112,
  lead: 'triangle',
  sections: {
    a: section(idle, 'Eb Cm Ab Bb Eb Gm Ab Bb', [
      'G4 . Bb4 . Eb5 . D5 .',
      'C5 - - . . . G4 .',
      'Ab4 . C5 . Eb5 . F5 .',
      'D5 - - - Bb4 . . .',
      'G5 . Eb5 . Bb4 . Eb5 .',
      'D5 . Bb4 . G4 - - .',
      'C5 . Eb5 . Ab5 . G5 .',
      'F5 - - - D5 . F5 .',
    ], { snare: '....x.......x.xx' }),
  },
  order: ['a'],
};

const sunny: Groove = {
  bass: '0.8.0.8.0.8.5.8.',
  comp: '..x...x...x...x.',
  kick: 'x...x...x...x...',
  snare: '....x.......x...',
  hat: 'x.x.x.x.x.x.x.x.',
};
const fill = { snare: '....x...x.x.xxxx', kick: 'x...x...x.......' };

/* Desk: D major, the hook is a climb that lands off the beat. */
const desk: Song = {
  bpm: 150,
  lead: 'square',
  sections: {
    a: section(sunny, 'D A Bm G D A G A', [
      'D5 F#5 A5 . F#5 A5 - B5',
      'A5 - E5 . C#5 - E5 .',
      'D5 F#5 B5 . A5 F#5 - D5',
      'G5 - - F#5 E5 . D5 .',
      'D5 F#5 A5 . F#5 A5 - D6',
      'C#6 - A5 . E5 - A5 .',
      'B5 . G5 . D5 G5 B5 .',
      'A5 - - . E5 F#5 G5 A5',
    ], fill),
    b: section(sunny, 'G A F#m Bm G A D A', [
      'B5 - - - D6 - B5 -',
      'C#6 - - - E6 - C#6 -',
      'A5 . C#6 . A5 F#5 - .',
      'B5 - F#5 - D5 - F#5 -',
      'G5 . B5 . D6 . B5 G5',
      'A5 . C#6 . E6 . C#6 A5',
      'D6 - - A5 F#5 - D5 -',
      'E5 . E5 . A5 . C#6 E6',
    ], fill),
  },
  order: ['a', 'b'],
};

const neon: Groove = {
  bass: '0..0..8...0..5..',
  comp: '...x..x....x..x.',
  kick: 'x.....x...x.....',
  snare: '....x.......x...',
  hat: 'xx.xxx.xxx.xxx.x',
};
const tumble = { snare: '....x..x.x..x.xx' };

/* Night: E minor, everything pushed a sixteenth early. */
const night: Song = {
  bpm: 140,
  lead: 'triangle',
  sections: {
    a: section(neon, 'Em C Am B7 Em C D B7', [
      'B4 . . E5 . . G5 . F#5 . E5 . . . . .',
      'G5 . . E5 . . C5 - - - . . D5 . E5 .',
      'A4 . . C5 . . E5 . A5 . G5 . E5 . . .',
      'F#5 - - . D#5 - - . B4 - - - . . . .',
      'B4 . . E5 . . G5 . B5 . A5 . G5 . . .',
      'E5 . . G5 . . C6 - - - . . B5 . G5 .',
      'F#5 . . A5 . . D6 . C6 . A5 . F#5 . . .',
      'B5 - - - - - . . F#5 . G5 . A5 . D#5 .',
    ], tumble),
    b: section(neon, 'Am D G C Am B7 Em B7', [
      'C6 . . A5 . . E5 . . . A5 . C6 . . .',
      'D6 . . A5 . . F#5 . . . A5 . D6 . . .',
      'B5 - - . G5 - - . D5 - - . G5 . B5 .',
      'C6 - - - . . G5 . E5 . . . G5 . . .',
      'A5 . . C6 . . E6 . D6 . C6 . A5 . . .',
      'B5 . . D#6 . . F#6 - - - . . D#6 . B5 .',
      'E6 - - - B5 - - - G5 - - - E5 - - -',
      'F#5 . A5 . B5 . D#6 . F#6 . . . B4 . . .',
    ], tumble),
  },
  order: ['a', 'b'],
};

const podium: Groove = {
  bass: '0.....0.5...8...',
  comp: 'x...x...x...x...',
  kick: 'x.......x.......',
  snare: '....x.......x...',
  hat: '..x...x...x...x.',
};

const results: Song = {
  bpm: 104,
  lead: 'triangle',
  sections: {
    a: section(podium, 'Bb F Gm Eb Bb F Eb F', [
      'F5 - D5 F5 Bb5 - - .',
      'A5 - F5 - C5 - F5 -',
      'G5 - Bb5 G5 D5 - - .',
      'Eb5 - G5 - Bb5 - G5 -',
      'F5 - D5 F5 D6 - C6 Bb5',
      'C6 - - A5 F5 - - .',
      'G5 - Eb5 - Bb4 - Eb5 G5',
      'F5 - - - . . C5 .',
    ]),
  },
  order: ['a'],
};

/** The last lap is the track's own tune, up a tone and hurried. */
export function finalLap(song: Song): Song {
  return { ...song, bpm: song.bpm + 14, transpose: 2 };
}

export const SONGS = { select, desk, night, results, deskFinal: finalLap(desk), nightFinal: finalLap(night) } as const;
