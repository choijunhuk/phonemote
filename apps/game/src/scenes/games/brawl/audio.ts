/**
 * The brawl's sound, all synthesised: no files to fetch and nothing to license.
 */
import { Chiptune } from '../../../ui/chiptune.js';
import { Synth, midiToFrequency, type Graph } from '../../../ui/synth.js';
import { SONGS, type BrawlSong } from './songs.js';
import type { BrawlEvent } from './types.js';

interface Charge {
  readonly source: OscillatorNode;
  readonly gain: GainNode;
}

export class BrawlAudio {
  private readonly synth = new Synth();
  private readonly tunes = new Chiptune(this.synth);
  private readonly charges = new Map<number, Charge>();

  get muted(): boolean {
    return this.synth.muted;
  }

  setMuted(muted: boolean): void {
    this.synth.setMuted(muted);
  }

  play(event: BrawlEvent, self: { readonly chargeLevel?: number }): void {
    // A charge ends with whatever happens to its owner, heard or not.
    if (event.kind === 'swing' || event.kind === 'hit' || event.kind === 'ko' || event.kind === 'shieldBreak') {
      this.stopCharge(event.id);
    }
    if (event.kind === 'finish') for (const id of [...this.charges.keys()]) this.stopCharge(id);

    const g = this.synth.ready();
    if (!g) return;
    const k = 1 + (Math.random() - 0.5) * 0.1;

    switch (event.kind) {
      case 'hit': {
        const w = Math.min(Math.max(event.weight, 0), 1);
        this.synth.tone(g, 'sine', { from: (230 - 90 * w) * k, to: 42, length: 0.09 + 0.2 * w, gain: 0.5 + 0.4 * w });
        this.synth.hiss(g, 'bandpass', { from: (3200 - 1400 * w) * k, to: 700, length: 0.04 + 0.1 * w, gain: 0.35 + 0.5 * w });
        if (event.move.startsWith('smash')) {
          this.synth.tone(g, 'triangle', { from: 130 * k, to: 38, length: 0.36, gain: 0.6 });
          this.synth.hiss(g, 'lowpass', { from: 1800, to: 120, at: 0.03, length: 0.45, gain: 0.3, attack: 0.02 });
        }
        if (event.lethal) {
          // The crunch: three splinters and a low square growl under them.
          for (const at of [0, 0.035, 0.08]) {
            this.synth.hiss(g, 'highpass', { from: (1400 + 3000 * at * 10) * k, at, length: 0.035, gain: 0.7 }, 3);
          }
          this.synth.tone(g, 'square', { from: 96 * k, to: 30, length: 0.3, gain: 0.35 });
        }
        break;
      }
      case 'shieldHit':
        this.synth.tone(g, 'sine', { from: 540 * k, to: 500, length: 0.11, gain: 0.25 });
        this.synth.tone(g, 'sine', { from: 1370 * k, to: 1330, length: 0.06, gain: 0.1 });
        this.synth.hiss(g, 'lowpass', { from: 900, length: 0.05, gain: 0.25 });
        break;
      case 'shieldBreak':
        this.synth.hiss(g, 'highpass', { from: 2500 * k, to: 6000, length: 0.35, gain: 0.55 });
        for (let i = 0; i < 7; i++) {
          this.synth.tone(g, 'triangle', { from: 1500 + Math.random() * 3200, at: i * 0.035, length: 0.16, gain: 0.16 });
        }
        this.synth.tone(g, 'sawtooth', { from: 420, to: 90, at: 0.1, length: 0.5, gain: 0.18 });
        break;
      case 'ko':
        this.synth.hiss(g, 'bandpass', { from: 300, to: 4200 * k, length: 0.34, gain: 0.55, attack: 0.3 }, 2);
        this.synth.tone(g, 'sawtooth', { from: 160 * k, to: 900, length: 0.34, gain: 0.14, attack: 0.28 });
        this.synth.tone(g, 'sine', { from: 140 * k, to: 28, at: 0.34, length: 0.9, gain: 0.95 });
        this.synth.hiss(g, 'lowpass', { from: 2400, to: 80, at: 0.34, length: 0.8, gain: 0.6 });
        break;
      case 'jump':
        this.synth.tone(g, 'sine', { from: (event.air ? 430 : 290) * k, to: event.air ? 860 : 600, length: 0.12, gain: 0.22 });
        this.synth.hiss(g, 'bandpass', { from: 700, to: 2200, length: 0.1, gain: 0.16, attack: 0.03 });
        break;
      case 'land': {
        const force = Math.min(1, Math.abs(event.speed) / 16);
        this.synth.tone(g, 'sine', { from: 140 * k, to: 55, length: 0.09, gain: 0.1 + 0.3 * force });
        this.synth.hiss(g, 'lowpass', { from: 900 * k, to: 150, length: 0.09, gain: 0.1 + 0.3 * force });
        break;
      }
      case 'swing': {
        const big = event.move.startsWith('smash') || event.move === 'recovery';
        this.synth.hiss(
          g,
          'bandpass',
          { from: (big ? 400 : 900) * k, to: (big ? 2600 : 2200) * k, length: big ? 0.24 : 0.11, gain: big ? 0.45 + 0.3 * event.charge : 0.3, attack: big ? 0.1 : 0.04 },
          1.6,
        );
        break;
      }
      case 'chargeStart':
        this.startCharge(g, event.id, self.chargeLevel ?? 0);
        break;
      case 'ledge':
        this.synth.tone(g, 'triangle', { from: 660 * k, to: 440, length: 0.07, gain: 0.16 });
        break;
      case 'respawn':
        [72, 76, 79].forEach((note, i) =>
          this.synth.tone(g, 'sine', { from: midiToFrequency(note), at: i * 0.06, length: 0.18, gain: 0.12 }),
        );
        break;
      case 'count':
        this.synth.tone(g, 'square', { from: 440, length: 0.14, gain: 0.16 });
        this.synth.tone(g, 'sine', { from: 220, length: 0.2, gain: 0.3 });
        break;
      case 'go':
        for (const note of [72, 76, 79, 84]) {
          this.synth.tone(g, 'square', { from: midiToFrequency(note), length: 0.45, gain: 0.09 });
        }
        this.synth.tone(g, 'sine', { from: 160, to: 60, length: 0.3, gain: 0.5 });
        break;
      case 'finish':
        // A victory sting: up the chord, then hold it.
        [67, 72, 76, 79].forEach((note, i) =>
          this.synth.tone(g, 'triangle', { from: midiToFrequency(note), at: 0.25 + i * 0.11, length: 0.2, gain: 0.3 }),
        );
        for (const note of [72, 76, 79, 84]) {
          this.synth.tone(g, 'triangle', { from: midiToFrequency(note), at: 0.72, length: 1.1, gain: 0.16 });
        }
        break;
      case 'over':
        break;
    }
  }

  /** A tone that climbs while the smash is held. */
  private startCharge(g: Graph, id: number, level: number): void {
    this.stopCharge(id);
    const now = g.ctx.currentTime;
    const osc = g.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180 + 500 * level + Math.random() * 20, now);
    osc.frequency.linearRampToValueAtTime(760, now + 1.4);
    const gain = g.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.15);
    osc.connect(gain).connect(g.sfx);
    // A cap in case nobody calls `stopCharge`.
    this.synth.start(osc, now, now + 2.5);
    this.charges.set(id, { source: osc, gain });
  }

  /** Cut a charge that was dropped without an event saying so. */
  stopCharge(id: number): void {
    const charge = this.charges.get(id);
    if (!charge) return;
    this.charges.delete(id);
    const now = charge.gain.context.currentTime;
    charge.gain.gain.setTargetAtTime(0.0001, now, 0.015);
    charge.source.stop(now + 0.08);
  }

  selectMove(): void {
    const g = this.synth.ready();
    if (g) this.synth.tone(g, 'triangle', { from: 620 + Math.random() * 40, to: 840, length: 0.06, gain: 0.2 });
  }

  selectReady(): void {
    const g = this.synth.ready();
    if (!g) return;
    this.synth.tone(g, 'square', { from: midiToFrequency(76), length: 0.1, gain: 0.1 });
    this.synth.tone(g, 'square', { from: midiToFrequency(83), at: 0.08, length: 0.22, gain: 0.1 });
    this.synth.hiss(g, 'lowpass', { from: 700, length: 0.08, gain: 0.3 });
  }

  startMusic(which: BrawlSong = 'battle'): void {
    this.tunes.play(SONGS[which]);
  }

  stopMusic(): void {
    this.tunes.stop();
  }

  duck(seconds: number): void {
    this.synth.duck(seconds);
  }

  dispose(): void {
    this.tunes.stop();
    this.synth.dispose();
    this.charges.clear();
  }
}
