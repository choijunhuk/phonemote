import { Chiptune } from '../../../ui/chiptune.js';
import { Synth, midiToFrequency } from '../../../ui/synth.js';
import { SONGS, type TableSong } from './songs.js';

/** Every noise a table game makes. All of it synthesized; nothing to download. */
export type Sound = keyof typeof SOUNDS;

type Play = (synth: Synth, g: NonNullable<ReturnType<Synth['ready']>>, strength: number) => void;

const chime = (notes: readonly number[], gap: number, length: number, gain: number, type: OscillatorType = 'triangle'): Play => {
  return (synth, g) => {
    notes.forEach((note, i) => synth.tone(g, type, { from: midiToFrequency(note), at: i * gap, length, gain }));
  };
};

const SOUNDS = {
  /** 3, 2, 1 … */
  tick: (s, g) => {
    s.tone(g, 'square', { from: 440, length: 0.14, gain: 0.16 });
    s.tone(g, 'sine', { from: 220, length: 0.2, gain: 0.3 });
  },
  go: (s, g) => {
    for (const note of [72, 76, 79, 84]) s.tone(g, 'square', { from: midiToFrequency(note), length: 0.5, gain: 0.08 });
    s.hiss(g, 'highpass', { from: 5000, length: 0.5, gain: 0.25 });
  },
  /** A menu: moving, and choosing. */
  move: chime([79], 0, 0.06, 0.12, 'square'),
  pick: chime([76, 83], 0.07, 0.16, 0.12, 'square'),
  good: chime([76, 81], 0.07, 0.2, 0.2),
  great: chime([72, 76, 79, 84, 88], 0.06, 0.32, 0.18),
  bad: (s, g) => {
    s.tone(g, 'sawtooth', { from: 220, to: 130, length: 0.32, gain: 0.14 });
    s.tone(g, 'square', { from: 208, to: 118, at: 0.02, length: 0.32, gain: 0.08 });
  },
  coin: chime([83, 88], 0.06, 0.2, 0.14, 'square'),
  /** Something struck: a ball, a pin, a toy. */
  hit: (s, g, k) => {
    s.tone(g, 'sine', { from: 210 + 120 * k, to: 60, length: 0.1 + 0.12 * k, gain: 0.35 + 0.45 * k });
    s.hiss(g, 'bandpass', { from: 2400, to: 700, length: 0.05 + 0.08 * k, gain: 0.25 + 0.35 * k });
  },
  /** Wood on wood, for pins and arrows in a target. */
  knock: (s, g, k) => {
    s.tone(g, 'triangle', { from: 780 + 240 * k, to: 420, length: 0.07, gain: 0.3 });
    s.hiss(g, 'bandpass', { from: 1700, to: 900, length: 0.05, gain: 0.3 }, 3);
  },
  whoosh: (s, g, k) => {
    s.hiss(g, 'bandpass', { from: 500, to: 1600 + 1800 * k, length: 0.16 + 0.14 * k, gain: 0.25 + 0.35 * k, attack: 0.06 }, 1.4);
  },
  /** A bow: the limbs taking the strain, and the string letting go. */
  creak: (s, g) => {
    for (let i = 0; i < 6; i++) s.hiss(g, 'bandpass', { from: 420 + i * 90, at: i * 0.075, length: 0.04, gain: 0.3 }, 7);
  },
  twang: (s, g, k) => {
    s.tone(g, 'sawtooth', { from: 196 + 40 * k, to: 92, length: 0.22, gain: 0.16 + 0.1 * k });
    s.tone(g, 'triangle', { from: 392, to: 180, length: 0.16, gain: 0.18 });
  },
  jump: (s, g) => {
    s.tone(g, 'sine', { from: 300, to: 620, length: 0.12, gain: 0.22 });
  },
  land: (s, g, k) => {
    s.tone(g, 'sine', { from: 140, to: 55, length: 0.09, gain: 0.12 + 0.3 * k });
    s.hiss(g, 'lowpass', { from: 900, to: 150, length: 0.09, gain: 0.12 + 0.3 * k });
  },
  /** Something soft and wet, quiet enough to hear twenty of. */
  squish: (s, g) => {
    s.tone(g, 'sine', { from: 260, to: 520, length: 0.05, gain: 0.09 });
    s.hiss(g, 'bandpass', { from: 1400, to: 600, length: 0.05, gain: 0.07 });
  },
  pop: (s, g) => {
    s.tone(g, 'sine', { from: 420, to: 1100, length: 0.07, gain: 0.3 });
  },
  splash: (s, g) => {
    s.hiss(g, 'lowpass', { from: 3200, to: 300, length: 0.5, gain: 0.5 });
    s.tone(g, 'sine', { from: 520, to: 120, length: 0.22, gain: 0.25 });
  },
  boom: (s, g) => {
    s.tone(g, 'sine', { from: 130, to: 26, length: 0.8, gain: 0.95 });
    s.hiss(g, 'lowpass', { from: 2600, to: 80, length: 0.7, gain: 0.6 });
  },
  buzzer: (s, g) => {
    for (const from of [196, 247]) s.tone(g, 'sawtooth', { from, length: 0.7, gain: 0.12 });
  },
  whistle: (s, g) => {
    for (const at of [0, 0.16]) s.tone(g, 'sine', { from: 2350, to: 2450, at, length: at ? 0.42 : 0.1, gain: 0.16 });
  },
  /** A camera: the mirror going up, then the curtain coming back. */
  shutter: (s, g) => {
    s.hiss(g, 'highpass', { from: 3000, length: 0.03, gain: 0.6 });
    s.tone(g, 'square', { from: 1800, to: 600, length: 0.03, gain: 0.18 });
    s.hiss(g, 'bandpass', { from: 1800, to: 900, at: 0.09, length: 0.05, gain: 0.45 }, 2);
  },
  /** A room full of people, for a second and a half. */
  cheer: (s, g) => {
    s.hiss(g, 'bandpass', { from: 900, to: 1500, length: 1.6, gain: 0.4, attack: 0.3 }, 0.7);
    s.hiss(g, 'bandpass', { from: 2200, to: 2800, at: 0.1, length: 1.3, gain: 0.18, attack: 0.35 }, 0.9);
    for (let i = 0; i < 9; i++) s.hiss(g, 'bandpass', { from: 1300 + (i % 3) * 300, at: 0.15 + i * 0.13, length: 0.04, gain: 0.25 }, 1.5);
  },
  aww: (s, g) => {
    for (const from of [330, 415]) s.tone(g, 'triangle', { from, to: from * 0.72, length: 0.7, gain: 0.1, attack: 0.1 });
  },
} satisfies Record<string, Play>;

export class TableAudio {
  private readonly synth = new Synth();
  private readonly tunes = new Chiptune(this.synth);

  setMuted(muted: boolean): void {
    this.synth.setMuted(muted);
  }

  /** `strength` 0..1 matters to hit, knock, whoosh and land. */
  play(sound: Sound, strength = 0.5): void {
    const g = this.synth.ready();
    if (g) (SOUNDS[sound] as Play)(this.synth, g, Math.min(1, Math.max(0, strength)));
  }

  music(song: TableSong | null): void {
    if (song === null) this.tunes.stop();
    else if (this.tunes.playing !== SONGS[song]) this.tunes.play(SONGS[song]);
  }

  /** Quieter music for a moment, under something worth hearing. */
  duck(seconds: number): void {
    this.synth.duck(seconds);
  }

  dispose(): void {
    this.tunes.stop();
    this.synth.dispose();
  }
}
