/**
 * A step sequencer whose songs are data.
 *
 * A bar is sixteen sixteenths. The lead is written out note by note; bass and
 * chords are written as rhythms and take their pitches from the bar's chord, so
 * a song's harmony is one readable row of names.
 */
import { midiToFrequency, type Graph, type Synth } from './synth.js';

export interface Bar {
  /** A chord name: C, Am, F#m, G7, Bb, Dm7. */
  readonly chord: string;
  /** 8 or 16 tokens: a note (E5, F#4), `-` to hold the one before, `.` to rest. */
  readonly lead: string;
  /** 16 characters: `0` root, `5` fifth, `8` octave, `.` rest. */
  readonly bass: string;
  /** 16 characters: `x` strikes the chord. */
  readonly comp: string;
  /** 16 characters each: `x` strikes. */
  readonly kick: string;
  readonly snare: string;
  readonly hat: string;
}

export interface Song {
  readonly bpm: number;
  /** Semitones added to every pitch. */
  readonly transpose?: number;
  readonly lead: OscillatorType;
  readonly sections: Readonly<Record<string, readonly Bar[]>>;
  /** Section names in playing order; the whole list loops. */
  readonly order: readonly string[];
}

export type Part = 'lead' | 'harmony' | 'bass' | 'kick' | 'snare' | 'hat';

export interface Note {
  readonly part: Part;
  /** MIDI note; 0 for drums. */
  readonly midi: number;
  /** Length in sixteenths. */
  readonly steps: number;
}

export const STEPS_PER_BAR = 16;

const PITCH: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function pitchClass(name: string): number {
  const base = PITCH[name[0]!];
  if (base === undefined) throw new Error(`not a note: ${name}`);
  return (base + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0) + 12) % 12;
}

export function noteToMidi(name: string): number {
  const match = /^([A-G][#b]?)(\d)$/.exec(name);
  if (!match) throw new Error(`not a note: ${name}`);
  return 12 * (Number(match[2]) + 1) + pitchClass(match[1]!);
}

/** Root position, around the middle of the keyboard. */
export function chordNotes(chord: string): number[] {
  const match = /^([A-G][#b]?)(m?)(7?)$/.exec(chord);
  if (!match) throw new Error(`not a chord: ${chord}`);
  const root = 55 + ((pitchClass(match[1]!) - 7 + 12) % 12);
  const notes = [root, root + (match[2] ? 3 : 4), root + 7];
  if (match[3]) notes.push(root + 10);
  return notes;
}

function leadNotes(bar: Bar, out: Note[][]): void {
  const tokens = bar.lead.trim().split(/\s+/);
  if (tokens.length !== 8 && tokens.length !== 16) throw new Error(`lead needs 8 or 16 tokens: ${bar.lead}`);
  const each = STEPS_PER_BAR / tokens.length;
  tokens.forEach((token, i) => {
    if (token === '.' || token === '-') return;
    let held = 1;
    while (tokens[i + held] === '-') held++;
    out[i * each]!.push({ part: 'lead', midi: noteToMidi(token), steps: held * each });
  });
}

/** Every step of one pass through the song, and what sounds on it. */
export function compileSong(song: Song): Note[][] {
  const steps: Note[][] = [];
  const shift = song.transpose ?? 0;
  for (const name of song.order) {
    const section = song.sections[name];
    if (!section) throw new Error(`no section ${name}`);
    for (const bar of section) {
      const out: Note[][] = Array.from({ length: STEPS_PER_BAR }, () => []);
      for (const row of [bar.bass, bar.comp, bar.kick, bar.snare, bar.hat]) {
        if (row.length !== STEPS_PER_BAR) throw new Error(`row needs 16 steps: "${row}"`);
      }
      leadNotes(bar, out);
      const chord = chordNotes(bar.chord);
      for (let i = 0; i < STEPS_PER_BAR; i++) {
        const low = bar.bass[i];
        if (low !== '.') {
          const above = low === '8' ? 12 : low === '5' ? 7 : 0;
          out[i]!.push({ part: 'bass', midi: chord[0]! - 12 + above, steps: 2 });
        }
        if (bar.comp[i] === 'x') for (const midi of chord) out[i]!.push({ part: 'harmony', midi, steps: 2 });
        for (const part of ['kick', 'snare', 'hat'] as const) {
          if (bar[part][i] === 'x') out[i]!.push({ part, midi: 0, steps: 1 });
        }
      }
      for (const step of out) {
        steps.push(shift ? step.map((n) => (n.midi ? { ...n, midi: n.midi + shift } : n)) : step);
      }
    }
  }
  return steps;
}

const LOOKAHEAD_S = 0.15;
const FADE_S = 0.35;

interface Deck {
  readonly song: Song;
  readonly steps: Note[][];
  readonly gain: GainNode;
  step: number;
}

export class Chiptune {
  private deck: Deck | null = null;
  private wanted: Song | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextAt = -1;
  private tempo = 1;

  constructor(private readonly synth: Synth) {}

  /** The song asked for, which may still be waiting for a bar line. */
  get playing(): Song | null {
    return this.wanted;
  }

  /** Start, or hand over to another song on the next bar line. */
  play(song: Song): void {
    this.wanted = song;
    if (this.timer === null) {
      this.nextAt = -1;
      // The interval only wakes the sequencer; the notes are timed by the audio clock.
      this.timer = setInterval(() => this.schedule(), 30);
    }
    this.schedule();
  }

  /** A multiplier on the song's own tempo. */
  setTempo(scale: number): void {
    this.tempo = scale;
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.wanted = null;
    this.drop();
  }

  private drop(): void {
    const g = this.synth.ready();
    if (this.deck && g) this.deck.gain.gain.setTargetAtTime(0, g.ctx.currentTime, FADE_S / 3);
    this.deck = null;
  }

  private schedule(): void {
    const g = this.synth.ready();
    if (!g || !this.wanted) return;
    const now = g.ctx.currentTime;
    // Just started, or the tab slept: pick up from now rather than catch up.
    if (this.nextAt < now) this.nextAt = now + 0.05;
    while (this.nextAt < now + LOOKAHEAD_S) {
      if (!this.deck || (this.deck.song !== this.wanted && this.deck.step % STEPS_PER_BAR === 0)) {
        this.swap(g, this.wanted, this.nextAt);
      }
      const deck = this.deck!;
      const sixteenth = 60 / (deck.song.bpm * this.tempo) / 4;
      for (const note of deck.steps[deck.step]!) this.sound(g, deck, note, this.nextAt - now, sixteenth);
      deck.step = (deck.step + 1) % deck.steps.length;
      this.nextAt += sixteenth;
    }
  }

  private swap(g: Graph, song: Song, at: number): void {
    const fading = this.deck !== null;
    this.deck?.gain.gain.setTargetAtTime(0, at, FADE_S / 3);
    const gain = g.ctx.createGain();
    if (fading) {
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(1, at + FADE_S);
    }
    gain.connect(g.music);
    this.deck = { song, steps: compileSong(song), gain, step: 0 };
  }

  private sound(g: Graph, deck: Deck, note: Note, at: number, sixteenth: number): void {
    const synth = this.synth;
    const bus = deck.gain;
    const from = note.midi ? midiToFrequency(note.midi) : 0;
    const length = note.steps * sixteenth;
    switch (note.part) {
      case 'lead':
        // A toy marimba: the note and a short bright partial.
        synth.tone(g, deck.song.lead, { from, at, length: length + 0.12, gain: deck.song.lead === 'square' ? 0.2 : 0.55, attack: 0.008 }, bus);
        synth.tone(g, 'sine', { from: from * 3, at, length: 0.05, gain: 0.12 }, bus);
        break;
      case 'harmony':
        synth.tone(g, 'triangle', { from, at, length: length + 0.06, gain: 0.14, attack: 0.012 }, bus);
        break;
      case 'bass':
        synth.tone(g, 'sine', { from, at, length: length + 0.05, gain: 0.7 }, bus);
        synth.tone(g, 'triangle', { from: from * 2, at, length: 0.08, gain: 0.14 }, bus);
        break;
      case 'kick':
        synth.tone(g, 'sine', { from: 130, to: 45, at, length: 0.12, gain: 0.75 }, bus);
        break;
      case 'snare':
        synth.hiss(g, 'bandpass', { from: 1900, at, length: 0.1, gain: 0.5 }, 0.8, bus);
        synth.tone(g, 'triangle', { from: 210, to: 150, at, length: 0.06, gain: 0.22 }, bus);
        break;
      case 'hat':
        synth.hiss(g, 'highpass', { from: 7500, at, length: 0.04, gain: 0.17 }, 0.7, bus);
        break;
    }
  }
}
