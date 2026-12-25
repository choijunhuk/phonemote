/** The brawl's four tunes. Original; the data format is in ui/chiptune.ts. */
import type { Bar, Song } from '../../../ui/chiptune.js';

export type BrawlSong = 'select' | 'battle' | 'rush' | 'results';

type Groove = Omit<Bar, 'chord' | 'lead'>;

/** One bar per chord over one groove; the last bar takes the fill, if given. */
function section(groove: Groove, chords: string, leads: readonly string[], fill?: Partial<Groove>): Bar[] {
  return chords.split(' ').map((chord, i) => ({
    ...groove,
    ...(i === leads.length - 1 ? fill : undefined),
    chord,
    lead: leads[i]!,
  }));
}

const lounge: Groove = {
  bass: '0.....5.0...5...',
  comp: '....x.....x.....',
  kick: 'x.......x.x.....',
  snare: '....x.......x...',
  hat: '..x...x...x...x.',
};

const select: Song = {
  bpm: 98,
  lead: 'triangle',
  sections: {
    a: section(lounge, 'F Dm Bb C F Dm Gm C', [
      'A4 - C5 . F5 - E5 C5',
      'D5 - - . A4 . C5 D5',
      'D5 - F5 . D5 - Bb4 .',
      'C5 - - - . . G4 A4',
      'A4 - C5 . F5 - G5 A5',
      'F5 - - . D5 . F5 E5',
      'D5 . Bb4 . G4 . Bb4 D5',
      'C5 - - - E5 - G5 .',
    ], { snare: '....x.......x.xx' }),
    b: section(lounge, 'Bb C Am Dm Gm C F C', [
      'F5 - . D5 F5 - G5 .',
      'E5 - - . C5 . E5 .',
      'E5 - . C5 A4 - C5 .',
      'F5 - - - D5 - - .',
      'Bb4 . D5 . G5 - F5 D5',
      'E5 - G5 - Bb5 - G5 E5',
      'F5 - - - A4 - C5 -',
      '. . G4 . C5 . E5 G5',
    ], { snare: '....x...x.x.xxxx' }),
  },
  order: ['a', 'b'],
};

const drive: Groove = {
  bass: '0.0...8.0.0...5.',
  comp: '..x...x...x...x.',
  kick: 'x.....x.x.......',
  snare: '....x.......x...',
  hat: 'x.x.x.x.x.x.x.x.',
};
const lift: Groove = { ...drive, bass: '0.8.0.8.0.8.0.8.', kick: 'x...x...x...x...' };
const bare: Groove = { bass: '0..0..0.........', comp: '................', kick: 'x.......x.......', snare: '................', hat: '....x.......x...' };
const roll = { snare: '....x.....x.xxxx', kick: 'x.....x.x...x...' };

/* The hook is the dotted call in bar one, E G E C D, which every A bar answers. */
const battle: Song = {
  bpm: 122,
  lead: 'triangle',
  sections: {
    a: section(drive, 'C Am F G C Am F G', [
      'E5 . G5 E5 . C5 D5 .',
      'C5 . E5 C5 . A4 . .',
      'F5 . A5 F5 . C5 D5 E5',
      'G5 . D5 . B4 D5 . .',
      'E5 . G5 E5 . C5 D5 .',
      'E5 . A5 G5 . E5 C5 .',
      'F5 E5 . D5 C5 . A4 C5',
      'D5 - - . G4 A4 B4 D5',
    ], roll),
    a2: section(drive, 'C Am F G Am F G C', [
      'E5 . G5 E5 . C5 D5 .',
      'C5 . E5 C5 . A4 C5 E5',
      'F5 . A5 F5 . C6 A5 F5',
      'G5 - - . D5 . G5 .',
      'A5 . E5 . C5 E5 . A5',
      'G5 F5 . C5 F5 . A5 .',
      'B5 . G5 . D5 F5 E5 D5',
      'C5 - - . E5 G5 C6 .',
    ], roll),
    b: section(lift, 'F G Em Am F G E7 G', [
      'A5 - - G5 F5 - C5 -',
      'B5 - - A5 G5 - D5 -',
      'G5 - - F5 E5 - B4 -',
      'C5 - E5 - A5 - - .',
      'A5 - - G5 F5 - A5 -',
      'B5 - - C6 D6 - B5 -',
      'G#5 - - - E5 - B4 -',
      'D5 . D5 . G5 . B5 .',
    ], roll),
    break: [
      ...section(bare, 'Am Am F F', ['. . . . . . . .', 'A4 . C5 . E5 . . .', '. . . . . . . .', 'A4 . C5 . F5 . . .']),
      ...section({ ...bare, hat: 'x.x.x.x.x.x.x.x.' }, 'Dm Em F G', [
        'D5 . F5 . A5 . . .',
        'E5 . G5 . B5 . . .',
        'F5 . A5 . C6 . A5 .',
        'G5 G5 . G5 . A5 B5 D6',
      ], { snare: 'x...x...x.x.xxxx' }),
    ],
  },
  order: ['a', 'a2', 'b', 'break'],
};

/** The same tune a tone up and in a hurry, without the breakdown's rest. */
const rush: Song = { ...battle, bpm: 144, transpose: 2, order: ['a', 'b'] };

const warm: Groove = {
  bass: '0.......5...8...',
  comp: 'x.....x...x.....',
  kick: 'x.......x.......',
  snare: '............x...',
  hat: '....x.......x...',
};

const results: Song = {
  bpm: 92,
  lead: 'triangle',
  sections: {
    a: section(warm, 'G Em C D G Bm C D', [
      'D5 - B4 D5 G5 - - .',
      'E5 - B4 - G4 - B4 .',
      'C5 - E5 G5 E5 - C5 .',
      'D5 - - - F#5 - A5 -',
      'G5 - - D5 B4 - D5 -',
      'F#5 - - D5 B4 - - .',
      'E5 - G5 - C6 - B5 A5',
      'A5 - - - . . D5 .',
    ]),
  },
  order: ['a'],
};

export const SONGS: Readonly<Record<BrawlSong, Song>> = { select, battle, rush, results };
