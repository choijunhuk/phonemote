/**
 * The brawl's sound, all synthesised: no files to fetch and nothing to license.
 *
 * Everything runs into one compressor and a soft clip, so four players landing
 * hits on the same tick gets louder without ever tearing.
 */
import { ensureContext } from '../../../ui/audio.js';
import type { BrawlEvent } from './types.js';

export const TEMPO_BPM = 116;
const STEP_S = 60 / TEMPO_BPM / 4;
const LOOKAHEAD_S = 0.15;

export function midiToFrequency(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

/* Four bars of eighths, C Am F G, as MIDI notes; 0 rests. */
const LEAD = [
  76, 0, 79, 76, 0, 72, 74, 0, /**/ 72, 0, 76, 72, 0, 69, 0, 0,
  77, 0, 81, 77, 0, 72, 74, 76, /**/ 79, 0, 74, 0, 71, 74, 0, 0,
];
const ROOTS = [48, 45, 41, 43];
/** Semitones above the bar's root on each eighth; -1 rests. */
const BASS = [0, -1, 12, -1, 7, -1, 12, -1];

export const MUSIC_STEPS = LEAD.length * 2;

/** What the sequencer plays on a sixteenth step, in Hz; null rests. */
export function musicStep(step: number): { lead: number | null; bass: number | null } {
  const at = ((step % MUSIC_STEPS) + MUSIC_STEPS) % MUSIC_STEPS;
  if (at % 2 === 1) return { lead: null, bass: null };
  const eighth = at / 2;
  const lead = LEAD[eighth]!;
  const offset = BASS[eighth % 8]!;
  return {
    lead: lead === 0 ? null : midiToFrequency(lead),
    bass: offset < 0 ? null : midiToFrequency(ROOTS[Math.floor(eighth / 8)]! + offset),
  };
}

interface Voice {
  /** Seconds from now. */
  readonly at?: number;
  readonly length: number;
  readonly gain: number;
  /** Start and end of a pitch or filter sweep, Hz. */
  readonly from: number;
  readonly to?: number;
  readonly attack?: number;
}

interface Graph {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly sfx: GainNode;
  readonly music: GainNode;
  readonly duck: GainNode;
  readonly noise: AudioBuffer;
}

interface Charge {
  readonly source: OscillatorNode;
  readonly gain: GainNode;
}

function buildGraph(ctx: AudioContext): Graph {
  const master = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -16;
  limiter.knee.value = 8;
  limiter.ratio.value = 14;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.18;
  // The compressor lets a fast transient through; the curve cannot.
  const clip = ctx.createWaveShaper();
  clip.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(((i - 512) / 512) * 1.5) * 0.95);
  limiter.connect(clip).connect(master).connect(ctx.destination);

  const sfx = ctx.createGain();
  sfx.gain.value = 0.8;
  sfx.connect(limiter);
  const duck = ctx.createGain();
  duck.connect(limiter);
  const music = ctx.createGain();
  music.gain.value = 0;
  music.connect(duck);

  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return { ctx, master, sfx, music, duck, noise };
}

const MUSIC_LEVEL = 0.045;

export class BrawlAudio {
  private graph: Graph | null = null;
  private readonly live = new Set<AudioScheduledSourceNode>();
  private readonly charges = new Map<number, Charge>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private nextStepAt = 0;
  private silent = false;
  private disposed = false;

  get muted(): boolean {
    return this.silent;
  }

  setMuted(muted: boolean): void {
    this.silent = muted;
    if (this.graph) this.graph.master.gain.value = muted ? 0 : 1;
  }

  /**
   * The graph, only while it can be heard. Anything scheduled on a suspended
   * context would all sound at once when it woke.
   */
  private ready(): Graph | null {
    if (this.disposed) return null;
    let ctx: AudioContext | null;
    try {
      ctx = ensureContext();
    } catch {
      return null;
    }
    if (!ctx) return null;
    if (!this.graph) {
      this.graph = buildGraph(ctx);
      this.setMuted(this.silent);
    }
    return ctx.state === 'running' ? this.graph : null;
  }

  private start(source: AudioScheduledSourceNode, from: number, until: number): void {
    this.live.add(source);
    source.onended = () => {
      this.live.delete(source);
      source.disconnect();
    };
    source.start(from);
    source.stop(until);
  }

  private envelope(graph: Graph, voice: Voice, bus: AudioNode): { gain: GainNode; from: number; until: number } {
    const from = graph.ctx.currentTime + (voice.at ?? 0);
    const until = from + voice.length;
    const gain = graph.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, from);
    gain.gain.exponentialRampToValueAtTime(voice.gain, from + (voice.attack ?? 0.004));
    gain.gain.exponentialRampToValueAtTime(0.0001, until);
    gain.connect(bus);
    return { gain, from, until };
  }

  private tone(graph: Graph, type: OscillatorType, voice: Voice, bus: AudioNode = graph.sfx): void {
    const { gain, from, until } = this.envelope(graph, voice, bus);
    const osc = graph.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(voice.from, from);
    if (voice.to !== undefined) osc.frequency.exponentialRampToValueAtTime(voice.to, until);
    osc.connect(gain);
    this.start(osc, from, until);
  }

  private hiss(graph: Graph, filter: BiquadFilterType, voice: Voice, q = 0.9, bus: AudioNode = graph.sfx): void {
    const { gain, from, until } = this.envelope(graph, voice, bus);
    const source = graph.ctx.createBufferSource();
    source.buffer = graph.noise;
    source.loop = true;
    const biquad = graph.ctx.createBiquadFilter();
    biquad.type = filter;
    biquad.Q.value = q;
    biquad.frequency.setValueAtTime(voice.from, from);
    if (voice.to !== undefined) biquad.frequency.exponentialRampToValueAtTime(voice.to, until);
    source.connect(biquad).connect(gain);
    this.start(source, from, until);
  }

  play(event: BrawlEvent, self: { readonly chargeLevel?: number }): void {
    // A charge ends with whatever happens to its owner, heard or not.
    if (event.kind === 'swing' || event.kind === 'hit' || event.kind === 'ko' || event.kind === 'shieldBreak') {
      this.stopCharge(event.id);
    }
    if (event.kind === 'finish') for (const id of [...this.charges.keys()]) this.stopCharge(id);

    const g = this.ready();
    if (!g) return;
    const k = 1 + (Math.random() - 0.5) * 0.1;

    switch (event.kind) {
      case 'hit': {
        const w = Math.min(Math.max(event.weight, 0), 1);
        this.tone(g, 'sine', { from: (230 - 90 * w) * k, to: 42, length: 0.09 + 0.2 * w, gain: 0.5 + 0.4 * w });
        this.hiss(g, 'bandpass', { from: (3200 - 1400 * w) * k, to: 700, length: 0.04 + 0.1 * w, gain: 0.35 + 0.5 * w });
        if (event.move.startsWith('smash')) {
          this.tone(g, 'triangle', { from: 130 * k, to: 38, length: 0.36, gain: 0.6 });
          this.hiss(g, 'lowpass', { from: 1800, to: 120, at: 0.03, length: 0.45, gain: 0.3, attack: 0.02 });
        }
        if (event.lethal) {
          // The crunch: three splinters and a low square growl under them.
          for (const at of [0, 0.035, 0.08]) {
            this.hiss(g, 'highpass', { from: (1400 + 3000 * at * 10) * k, at, length: 0.035, gain: 0.7 }, 3);
          }
          this.tone(g, 'square', { from: 96 * k, to: 30, length: 0.3, gain: 0.35 });
        }
        break;
      }
      case 'shieldHit':
        this.tone(g, 'sine', { from: 540 * k, to: 500, length: 0.11, gain: 0.25 });
        this.tone(g, 'sine', { from: 1370 * k, to: 1330, length: 0.06, gain: 0.1 });
        this.hiss(g, 'lowpass', { from: 900, length: 0.05, gain: 0.25 });
        break;
      case 'shieldBreak':
        this.hiss(g, 'highpass', { from: 2500 * k, to: 6000, length: 0.35, gain: 0.55 });
        for (let i = 0; i < 7; i++) {
          this.tone(g, 'triangle', { from: 1500 + Math.random() * 3200, at: i * 0.035, length: 0.16, gain: 0.16 });
        }
        this.tone(g, 'sawtooth', { from: 420, to: 90, at: 0.1, length: 0.5, gain: 0.18 });
        break;
      case 'ko':
        this.hiss(g, 'bandpass', { from: 300, to: 4200 * k, length: 0.34, gain: 0.55, attack: 0.3 }, 2);
        this.tone(g, 'sawtooth', { from: 160 * k, to: 900, length: 0.34, gain: 0.14, attack: 0.28 });
        this.tone(g, 'sine', { from: 140 * k, to: 28, at: 0.34, length: 0.9, gain: 0.95 });
        this.hiss(g, 'lowpass', { from: 2400, to: 80, at: 0.34, length: 0.8, gain: 0.6 });
        break;
      case 'jump':
        this.tone(g, 'sine', { from: (event.air ? 430 : 290) * k, to: event.air ? 860 : 600, length: 0.12, gain: 0.22 });
        this.hiss(g, 'bandpass', { from: 700, to: 2200, length: 0.1, gain: 0.16, attack: 0.03 });
        break;
      case 'land': {
        const force = Math.min(1, Math.abs(event.speed) / 16);
        this.tone(g, 'sine', { from: 140 * k, to: 55, length: 0.09, gain: 0.1 + 0.3 * force });
        this.hiss(g, 'lowpass', { from: 900 * k, to: 150, length: 0.09, gain: 0.1 + 0.3 * force });
        break;
      }
      case 'swing': {
        const big = event.move.startsWith('smash') || event.move === 'recovery';
        this.hiss(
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
        this.tone(g, 'triangle', { from: 660 * k, to: 440, length: 0.07, gain: 0.16 });
        break;
      case 'respawn':
        [72, 76, 79].forEach((note, i) =>
          this.tone(g, 'sine', { from: midiToFrequency(note), at: i * 0.06, length: 0.18, gain: 0.12 }),
        );
        break;
      case 'count':
        this.tone(g, 'square', { from: 440, length: 0.14, gain: 0.16 });
        this.tone(g, 'sine', { from: 220, length: 0.2, gain: 0.3 });
        break;
      case 'go':
        for (const note of [72, 76, 79, 84]) {
          this.tone(g, 'square', { from: midiToFrequency(note), length: 0.45, gain: 0.09 });
        }
        this.tone(g, 'sine', { from: 160, to: 60, length: 0.3, gain: 0.5 });
        break;
      case 'finish':
        // A victory sting: up the chord, then hold it.
        [67, 72, 76, 79].forEach((note, i) =>
          this.tone(g, 'triangle', { from: midiToFrequency(note), at: 0.25 + i * 0.11, length: 0.2, gain: 0.3 }),
        );
        for (const note of [72, 76, 79, 84]) {
          this.tone(g, 'triangle', { from: midiToFrequency(note), at: 0.72, length: 1.1, gain: 0.16 });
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
    // ponytail: a charge dropped without an event (none exists for that) rings until this cap.
    this.start(osc, now, now + 2.5);
    this.charges.set(id, { source: osc, gain });
  }

  private stopCharge(id: number): void {
    const charge = this.charges.get(id);
    if (!charge || !this.graph) return;
    this.charges.delete(id);
    const now = this.graph.ctx.currentTime;
    charge.gain.gain.setTargetAtTime(0.0001, now, 0.015);
    charge.source.stop(now + 0.08);
  }

  selectMove(): void {
    const g = this.ready();
    if (g) this.tone(g, 'triangle', { from: 620 + Math.random() * 40, to: 840, length: 0.06, gain: 0.2 });
  }

  selectReady(): void {
    const g = this.ready();
    if (!g) return;
    this.tone(g, 'square', { from: midiToFrequency(76), length: 0.1, gain: 0.1 });
    this.tone(g, 'square', { from: midiToFrequency(83), at: 0.08, length: 0.22, gain: 0.1 });
    this.hiss(g, 'lowpass', { from: 700, length: 0.08, gain: 0.3 });
  }

  startMusic(): void {
    if (this.timer !== null || this.disposed) return;
    this.step = 0;
    this.nextStepAt = -1;
    // The interval only wakes the sequencer; the notes are timed by the audio clock.
    this.timer = setInterval(() => this.schedule(), 30);
    this.schedule();
  }

  stopMusic(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
    if (this.graph) this.graph.music.gain.setTargetAtTime(0, this.graph.ctx.currentTime, 0.05);
  }

  private schedule(): void {
    const g = this.ready();
    if (!g) return;
    const now = g.ctx.currentTime;
    // Just started, or the tab slept: pick up from now rather than catch up.
    if (this.nextStepAt < now) {
      this.nextStepAt = now + 0.05;
      g.music.gain.setTargetAtTime(MUSIC_LEVEL, now, 0.05);
    }
    while (this.nextStepAt < now + LOOKAHEAD_S) {
      this.playStep(g, this.step, this.nextStepAt - now);
      this.step = (this.step + 1) % MUSIC_STEPS;
      this.nextStepAt += STEP_S;
    }
  }

  private playStep(g: Graph, step: number, at: number): void {
    const { lead, bass } = musicStep(step);
    if (lead !== null) {
      // A toy marimba: the note and a short bright partial.
      this.tone(g, 'triangle', { from: lead, at, length: 0.24, gain: 0.5 }, g.music);
      this.tone(g, 'sine', { from: lead * 3, at, length: 0.05, gain: 0.14 }, g.music);
    }
    if (bass !== null) this.tone(g, 'sine', { from: bass, at, length: 0.2, gain: 0.8 }, g.music);
    if (step % 8 === 0) this.tone(g, 'sine', { from: 120, to: 45, at, length: 0.12, gain: 0.7 }, g.music);
    if (step % 4 === 2) this.hiss(g, 'highpass', { from: 7000, at, length: 0.05, gain: 0.2 }, 0.7, g.music);
  }

  duck(seconds: number): void {
    const g = this.ready();
    if (!g) return;
    const now = g.ctx.currentTime;
    g.duck.gain.cancelScheduledValues(now);
    g.duck.gain.setTargetAtTime(0.15, now, 0.03);
    g.duck.gain.setTargetAtTime(1, now + seconds, 0.25);
  }

  dispose(): void {
    this.stopMusic();
    this.disposed = true;
    for (const source of this.live) source.stop();
    this.live.clear();
    this.charges.clear();
    // The context is the app's; only this graph goes.
    this.graph?.master.disconnect();
    this.graph = null;
  }
}
