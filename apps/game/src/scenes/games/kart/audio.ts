/**
 * The race's sound, synthesised. Engines and tyres follow the state; everything
 * with a beginning and an end comes from events.
 */
import { Chiptune } from '../../../ui/chiptune.js';
import { Synth, midiToFrequency, type Graph, type Voice } from '../../../ui/synth.js';
import { viewports } from './hud.js';
import { SONGS, type KartSong } from './songs.js';
import { TICK_HZ, type ItemKey, type Kart, type RaceEvent, type RaceState } from './types.js';

interface Motor {
  readonly graph: Graph;
  readonly osc: OscillatorNode;
  readonly sub: OscillatorNode;
  readonly noise: AudioBufferSourceNode;
  readonly filter: BiquadFilterNode;
  readonly engine: GainNode;
  readonly squealFilter: BiquadFilterNode;
  readonly squeal: GainNode;
  readonly pan: StereoPannerNode;
  /** Seconds until the roulette ticks again. */
  tick: number;
}

/** A toy motor's pitch for a speed in m/s. */
export function enginePitch(speed: number, boosting: boolean): number {
  return 68 + Math.min(Math.abs(speed), 45) * 7.5 + (boosting ? 60 : 0);
}

/** Where a person's half of the screen puts them between the speakers, -1..1. */
export function panFor(index: number, count: number): number {
  const rect = viewports(count)[index];
  return rect ? (rect.x + rect.w / 2 - 0.5) * 1.4 : 0;
}

const SQUEAL_HZ = [1300, 1700, 2200, 2900] as const;
/** How long an engine lasts without `update` before it fades. */
const HOLD_S = 0.25;

export class KartAudio {
  private readonly synth = new Synth();
  private readonly tunes = new Chiptune(this.synth);
  private readonly motors = new Map<number, Motor>();
  private people: readonly number[] = [];
  private track: 'desk' | 'night' = 'desk';

  get muted(): boolean {
    return this.synth.muted;
  }

  setMuted(muted: boolean): void {
    this.synth.setMuted(muted);
  }

  /** Every frame: engines, tyres and the item roulette of the people playing. */
  update(state: RaceState, people: readonly number[], dt: number): void {
    this.people = people;
    this.track = state.config.track;
    const g = this.synth.ready();
    if (!g) return;
    for (const [id, motor] of this.motors) {
      if (!people.includes(id)) this.park(id, motor);
    }
    if (state.phase === 'over') {
      for (const [id, motor] of this.motors) this.park(id, motor);
      return;
    }
    people.forEach((id, i) => {
      const kart = state.karts.find((k) => k.id === id);
      if (kart && !kart.cpu) this.drive(g, this.motors.get(id) ?? this.build(g, id), kart, panFor(i, people.length), people.length, dt);
    });
  }

  private build(g: Graph, id: number): Motor {
    const { ctx } = g;
    const now = ctx.currentTime;
    const pan = ctx.createStereoPanner();
    pan.connect(g.sfx);
    const engine = ctx.createGain();
    engine.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.connect(engine).connect(pan);
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const sub = ctx.createOscillator();
    sub.type = 'square';
    // A little apart per player, so that four motors do not beat as one.
    osc.detune.value = this.motors.size * 14;
    sub.detune.value = -this.motors.size * 9;
    osc.connect(filter);
    sub.connect(filter);
    const squeal = ctx.createGain();
    squeal.gain.value = 0;
    const squealFilter = ctx.createBiquadFilter();
    squealFilter.type = 'bandpass';
    squealFilter.Q.value = 9;
    const noise = ctx.createBufferSource();
    noise.buffer = g.noise;
    noise.loop = true;
    noise.connect(squealFilter).connect(squeal).connect(pan);
    for (const source of [osc, sub, noise]) this.synth.start(source, now);
    const motor: Motor = { graph: g, osc, sub, noise, filter, engine, squealFilter, squeal, pan, tick: 0 };
    this.motors.set(id, motor);
    return motor;
  }

  private drive(g: Graph, motor: Motor, kart: Kart, pan: number, players: number, dt: number): void {
    const now = g.ctx.currentTime;
    const pitch = enginePitch(kart.speed, kart.boost > 0);
    motor.pan.pan.setTargetAtTime(pan, now, 0.05);
    motor.osc.frequency.setTargetAtTime(pitch, now, 0.06);
    motor.sub.frequency.setTargetAtTime(pitch / 2, now, 0.06);
    motor.filter.frequency.setTargetAtTime(300 + pitch * 3, now, 0.06);
    // Four motors are not four times as loud as one.
    const level = (0.007 / Math.sqrt(players)) * (kart.respawnIn > 0 ? 0 : kart.finishedAt !== null ? 0.4 : 1);
    this.hold(motor.engine.gain, level, now);
    const sliding = kart.drift !== 0 && kart.grounded;
    motor.squealFilter.frequency.setTargetAtTime(SQUEAL_HZ[kart.driftLevel] + Math.random() * 120, now, 0.03);
    this.hold(motor.squeal.gain, sliding ? (0.022 + 0.007 * kart.driftLevel) / Math.sqrt(players) : 0, now);

    if (kart.rolling > 0) {
      motor.tick -= dt;
      if (motor.tick <= 0) {
        // Slows as the roulette settles.
        motor.tick = 0.06 + Math.max(0, 1 - kart.rolling / TICK_HZ) * 0.1;
        this.synth.tone(g, 'square', { from: 900 + (kart.rolling % 5) * 90, length: 0.03, gain: 0.04 }, motor.pan);
      }
    } else motor.tick = 0;
  }

  /** Set a level that lets go by itself if nobody renews it, as when paused. */
  private hold(param: AudioParam, level: number, now: number): void {
    param.cancelScheduledValues(now);
    param.setTargetAtTime(level, now, 0.05);
    param.setTargetAtTime(0, now + HOLD_S, 0.08);
  }

  private park(id: number, motor: Motor): void {
    const now = motor.graph.ctx.currentTime;
    for (const gain of [motor.engine.gain, motor.squeal.gain]) {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(0, now, 0.05);
    }
    for (const source of [motor.osc, motor.sub, motor.noise]) source.stop(now + 0.4);
    this.motors.delete(id);
  }

  play(event: RaceEvent, state: RaceState): void {
    if (event.kind === 'over') for (const [id, motor] of this.motors) this.park(id, motor);
    const g = this.synth.ready();
    if (!g) return;

    // Whose noise it is: CPUs keep theirs to themselves unless a person is involved.
    const person = (id: number): boolean => state.karts.some((k) => k.id === id && !k.cpu);
    if (event.kind === 'bump') {
      if (!person(event.a) && !person(event.b)) return;
    } else if (event.kind === 'hit') {
      if (!person(event.id) && !person(event.by)) return;
    } else if (event.kind === 'itemUsed') {
      // Heard from anyone: they all change what the people have to do.
    } else if ('id' in event && !person(event.id)) return;

    const s = this.synth;
    const k = 1 + (Math.random() - 0.5) * 0.08;
    const bus = 'id' in event ? (this.motors.get(event.id)?.pan ?? g.sfx) : g.sfx;
    const tone = (type: OscillatorType, voice: Voice): void => s.tone(g, type, voice, bus);
    const hiss = (type: BiquadFilterType, voice: Voice, q?: number): void => s.hiss(g, type, voice, q, bus);
    const arpeggio = (notes: readonly number[], step: number, gain: number, type: OscillatorType = 'triangle'): void =>
      notes.forEach((note, i) => tone(type, { from: midiToFrequency(note), at: i * step, length: step * 2, gain }));

    switch (event.kind) {
      case 'count':
        tone('square', { from: 440, length: 0.18, gain: 0.18 });
        break;
      case 'go':
        tone('square', { from: 880, length: 0.6, gain: 0.2 });
        tone('triangle', { from: 1320, length: 0.6, gain: 0.16 });
        break;
      case 'rocketStart':
        arpeggio([72, 79, 84, 91], 0.05, 0.2, 'square');
        hiss('bandpass', { from: 500, to: 4000, length: 0.5, gain: 0.5, attack: 0.05 }, 1.2);
        break;
      case 'driftStart':
        hiss('bandpass', { from: 900 * k, to: 1600, length: 0.12, gain: 0.3 }, 3);
        break;
      case 'driftLevel':
        // Each level a step higher.
        arpeggio([[76, 83], [79, 86], [83, 90]][event.level - 1]!, 0.05, 0.22, 'square');
        break;
      case 'driftEnd':
        if (event.level > 0) hiss('highpass', { from: 3000, to: 900, length: 0.1, gain: 0.25 });
        break;
      case 'gaugeFull':
        arpeggio([72, 76, 79, 84], 0.04, 0.2);
        break;
      case 'boost':
        hiss('bandpass', { from: 350 * k, to: 3200, length: 0.45, gain: event.from === 'drift' ? 0.3 : 0.5, attack: 0.04 }, 1.4);
        tone('sawtooth', { from: 140 * k, to: 520, length: 0.35, gain: 0.14 });
        break;
      case 'jump':
        tone('sine', { from: 260 * k, to: 720, length: 0.2, gain: 0.22 });
        break;
      case 'land': {
        const force = Math.min(1, Math.abs(event.speed) / 12);
        tone('sine', { from: 150 * k, to: 55, length: 0.11, gain: 0.15 + 0.35 * force });
        hiss('lowpass', { from: 900, to: 150, length: 0.1, gain: 0.15 + 0.3 * force });
        break;
      }
      case 'wall':
      case 'bump': {
        const force = Math.min(1, Math.abs(event.speed) / 20);
        tone('sine', { from: (event.kind === 'bump' ? 330 : 190) * k, to: 80, length: 0.1, gain: 0.2 + 0.4 * force });
        hiss('bandpass', { from: 1500, to: 500, length: 0.07, gain: 0.2 + 0.35 * force });
        break;
      }
      case 'box':
        hiss('highpass', { from: 2500, to: 6000, length: 0.14, gain: 0.35 });
        tone('triangle', { from: 520 * k, to: 1040, length: 0.1, gain: 0.2 });
        break;
      case 'itemReady':
        arpeggio([84, 88, 91], 0.06, 0.2, 'square');
        break;
      case 'itemUsed':
        this.item(event.item, tone, hiss, arpeggio);
        break;
      case 'hit':
        // Spinning: a slide whistle going round and down.
        for (let i = 0; i < 4; i++) tone('triangle', { from: (1100 - i * 180) * k, to: (500 - i * 90) * k, at: i * 0.13, length: 0.13, gain: 0.25 });
        hiss(event.with === 'jelly' ? 'lowpass' : 'bandpass', { from: event.with === 'jelly' ? 700 : 1800, to: 200, length: 0.25, gain: 0.5 });
        break;
      case 'blocked':
        tone('sine', { from: 900 * k, to: 180, length: 0.09, gain: 0.4 });
        hiss('highpass', { from: 4000, length: 0.06, gain: 0.35 });
        break;
      case 'warned':
        for (let i = 0; i < 3; i++) tone('square', { from: 1240, at: i * 0.16, length: 0.08, gain: 0.2 });
        break;
      case 'fall':
        tone('triangle', { from: 900, to: 110, length: 0.7, gain: 0.3 });
        break;
      case 'respawn':
        arpeggio([72, 76, 79], 0.07, 0.16, 'sine');
        break;
      case 'lap':
        if (event.final) arpeggio([79, 79, 79, 84, 88], 0.1, 0.22, 'square');
        else arpeggio([76, 83], 0.09, 0.2);
        break;
      case 'place':
        if (event.to < event.from) arpeggio([76, 83], 0.05, 0.14);
        else arpeggio([71, 64], 0.06, 0.12);
        break;
      case 'finish':
        s.duck(2);
        arpeggio([67, 72, 76, 79], 0.11, 0.28);
        for (const note of [72, 76, 79, 84]) tone('triangle', { from: midiToFrequency(note), at: 0.5, length: event.place === 1 ? 1.4 : 0.8, gain: 0.16 });
        break;
      case 'over':
        break;
    }
  }

  private item(
    item: ItemKey,
    tone: (type: OscillatorType, voice: Voice) => void,
    hiss: (type: BiquadFilterType, voice: Voice, q?: number) => void,
    arpeggio: (notes: readonly number[], step: number, gain: number, type?: OscillatorType) => void,
  ): void {
    switch (item) {
      case 'cola':
        // The tab, then the fizz.
        tone('square', { from: 1800, to: 300, length: 0.05, gain: 0.3 });
        hiss('highpass', { from: 5000, to: 2500, at: 0.05, length: 0.5, gain: 0.35, attack: 0.03 });
        break;
      case 'eraser':
        hiss('bandpass', { from: 600, to: 1500, length: 0.3, gain: 0.45, attack: 0.05 }, 4);
        break;
      case 'jelly':
        tone('sine', { from: 320, to: 90, length: 0.16, gain: 0.35 });
        tone('sine', { from: 200, to: 420, at: 0.1, length: 0.12, gain: 0.2 });
        break;
      case 'popup':
        for (const at of [0, 0.18]) {
          tone('sine', { from: midiToFrequency(88), at, length: 0.14, gain: 0.25 });
          tone('sine', { from: midiToFrequency(93), at: at + 0.07, length: 0.16, gain: 0.22 });
        }
        break;
      case 'bubble':
        arpeggio([72, 79, 84, 88], 0.04, 0.16, 'sine');
        break;
      case 'magnet':
        tone('sawtooth', { from: 110, to: 440, length: 0.45, gain: 0.16 });
        tone('sine', { from: 220, to: 880, length: 0.45, gain: 0.2 });
        break;
    }
  }

  startMusic(which: KartSong): void {
    this.tunes.play(which === 'final' ? SONGS[`${this.track}Final`] : SONGS[which]);
  }

  stopMusic(): void {
    this.tunes.stop();
  }

  duck(seconds: number): void {
    this.synth.duck(seconds);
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
    // A toy horn's worth of body.
    this.synth.tone(g, 'sawtooth', { from: 392, length: 0.16, gain: 0.08 });
  }

  dispose(): void {
    this.tunes.stop();
    this.synth.dispose();
    this.motors.clear();
  }
}
