/**
 * The few voices both racing and brawling are made of, and the chain they all
 * end in: one compressor and a soft clip, so four players making noise on the
 * same tick gets louder without ever tearing.
 */
import { ensureContext } from './audio.js';

export function midiToFrequency(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

export interface Voice {
  /** Seconds from now. */
  readonly at?: number;
  readonly length: number;
  readonly gain: number;
  /** Start and end of a pitch or filter sweep, Hz. */
  readonly from: number;
  readonly to?: number;
  readonly attack?: number;
}

export interface Graph {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly sfx: GainNode;
  /** Where songs play; `duck` sits between it and the limiter. */
  readonly music: GainNode;
  readonly duck: GainNode;
  readonly noise: AudioBuffer;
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
  music.gain.value = 0.045;
  music.connect(duck);

  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return { ctx, master, sfx, music, duck, noise };
}

export class Synth {
  private graph: Graph | null = null;
  private readonly live = new Set<AudioScheduledSourceNode>();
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
  ready(): Graph | null {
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

  /** Start a source and remember it, so that `dispose` can stop it. */
  start(source: AudioScheduledSourceNode, from: number, until?: number): void {
    this.live.add(source);
    source.onended = () => {
      this.live.delete(source);
      source.disconnect();
    };
    source.start(from);
    if (until !== undefined) source.stop(until);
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

  tone(graph: Graph, type: OscillatorType, voice: Voice, bus: AudioNode = graph.sfx): void {
    const { gain, from, until } = this.envelope(graph, voice, bus);
    const osc = graph.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(voice.from, from);
    if (voice.to !== undefined) osc.frequency.exponentialRampToValueAtTime(voice.to, until);
    osc.connect(gain);
    this.start(osc, from, until);
  }

  hiss(graph: Graph, filter: BiquadFilterType, voice: Voice, q = 0.9, bus: AudioNode = graph.sfx): void {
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

  /** Dip the music for `seconds`, so that something else can be heard. */
  duck(seconds: number): void {
    const g = this.ready();
    if (!g) return;
    const now = g.ctx.currentTime;
    g.duck.gain.cancelScheduledValues(now);
    g.duck.gain.setTargetAtTime(0.15, now, 0.03);
    g.duck.gain.setTargetAtTime(1, now + seconds, 0.25);
  }

  dispose(): void {
    this.disposed = true;
    for (const source of this.live) source.stop();
    this.live.clear();
    // The context is the app's; only this graph goes.
    this.graph?.master.disconnect();
    this.graph = null;
  }
}
