import { BUTTON, SENSOR_FLAG, type ButtonName, type SensorFrame } from '@phonemote/protocol';
import { ComplementaryFilter, type FusionOptions } from './ComplementaryFilter.js';
import { GyroBias } from './GyroBias.js';
import { Stillness, type StillnessOptions } from './Stillness.js';
import { StrokeDetector, type StrokeOptions } from './StrokeDetector.js';
import { normalize } from './SensorNormalizer.js';
import { PointerMode, type PointerOptions } from './PointerMode.js';
import { SwingDetector, type PowerScale } from './SwingDetector.js';
import { TiltMode, type TiltOptions } from './TiltMode.js';
import type { CanonicalAngles, CanonicalSensorFrame, GameAction } from './types.js';

/**
 * Turns canonical frames into the GameAction stream scenes consume
 * (ARCHITECTURE.md 7.3). Scenes never see anything upstream of this.
 *
 * Button edges are produced here, not on the phone: the phone reports the
 * current mask and this compares it with the previous frame, so a dropped
 * packet cannot strand a button in the "held" state forever.
 */

export interface InputMapperConfig {
  readonly pointer?: PointerOptions | false;
  readonly swing?: boolean;
  /** Emit the gravity direction every frame, for pose-holding games. */
  readonly pose?: boolean;
  readonly tilt?: TiltOptions | false;
  /**
   * Fuse gyro with gravity before the modes see the pose. On by default: it
   * costs nothing and takes the shake out of tilt. The debug overlay keeps
   * showing the unfused canonical values, so the axis check stays honest.
   */
  readonly fusion?: FusionOptions | false;
  /**
   * Report how still the phone is being held, every frame.
   *
   * Games use it three ways: judging stillness outright, measuring aim wobble,
   * and taking a grip reference without asking for a button press.
   */
  readonly stillness?: StillnessOptions | boolean;
  /**
   * Emit a `release` action when the trigger is let go, carrying the motion
   * under way at that instant (ARCHITECTURE.md D49).
   */
  readonly release?: boolean;
  /**
   * Detect slow, deliberate out-and-back gestures — a putt, a half swing.
   *
   * The swing detector starts at 400 deg/s because below that lies every
   * accidental wobble. A putting stroke has no threshold to cross at all, only
   * a point where it turns around.
   */
  readonly stroke?: StrokeOptions | boolean;
  /** Report the phone's thumb stick on every frame. */
  readonly stick?: boolean;
}

export interface PlayerInputState {
  /** True while the phone is resending a reading its sensors already gave. */
  readonly sensorStalled: boolean;
  readonly motionSeq: number;
}

const BUTTON_ENTRIES = Object.entries(BUTTON) as ReadonlyArray<[ButtonName, number]>;

interface PlayerState {
  lastTimestamp: number | null;
  /** For the trapezoid step (ARCHITECTURE.md D39). */
  lastRate: CanonicalAngles | null;
  lastMotionSeq: number | null;
  stalled: boolean;
  buttons: number;
  lastCanonical: CanonicalSensorFrame | null;
  lastFused: CanonicalSensorFrame | null;
  pointer: PointerMode | null;
  swing: SwingDetector | null;
  tilt: TiltMode | null;
  fusion: ComplementaryFilter | null;
  stillness: Stillness | null;
  stroke: StrokeDetector | null;
  /** Always on: every consumer downstream benefits and nothing wants the bias. */
  bias: GyroBias;
  calibrationPending: boolean;
  /** Set while the trigger is held, for the release action. */
  trigger: {
    at: number;
    yaw: number;
    pitch: number;
    roll: number;
    /** Fastest |omega| while held, and when, for the delivery's real speed. */
    peak: number;
    peakAt: number;
  } | null;
}

export class InputMapper {
  private readonly players = new Map<number, PlayerState>();

  constructor(private config: InputMapperConfig = {}) {}

  private makePointer(): PointerMode | null {
    const { pointer } = this.config;
    return pointer === false || pointer === undefined ? null : new PointerMode(pointer);
  }

  private makeTilt(): TiltMode | null {
    const { tilt } = this.config;
    return tilt === false || tilt === undefined ? null : new TiltMode(tilt);
  }

  private makeFusion(): ComplementaryFilter | null {
    return this.config.fusion === false ? null : new ComplementaryFilter(this.config.fusion);
  }

  private makeStroke(): StrokeDetector | null {
    const { stroke } = this.config;
    if (stroke === undefined || stroke === false) return null;
    return new StrokeDetector(stroke === true ? {} : stroke);
  }

  private makeStillness(): Stillness | null {
    const { stillness } = this.config;
    if (stillness === undefined || stillness === false) return null;
    return new Stillness(stillness === true ? {} : stillness);
  }

  private stateFor(playerId: number): PlayerState {
    const existing = this.players.get(playerId);
    if (existing) return existing;

    const created: PlayerState = {
      lastTimestamp: null,
      lastRate: null,
      lastMotionSeq: null,
      stalled: false,
      buttons: 0,
      lastCanonical: null,
      lastFused: null,
      pointer: this.makePointer(),
      swing: this.config.swing === true ? new SwingDetector() : null,
      tilt: this.makeTilt(),
      fusion: this.makeFusion(),
      stillness: this.makeStillness(),
      stroke: this.makeStroke(),
      bias: new GyroBias(),
      calibrationPending: false,
      trigger: null,
    };
    this.players.set(playerId, created);
    return created;
  }

  /**
   * Turns modes on and off in place.
   *
   * Rebuilding the mapper between scenes used to throw away the tilt
   * calibration the previous scene had just taken, along with the fused pose,
   * the swing cooldown and the frame timing. That is why the calibration
   * screen was pure ceremony.
   */
  setConfig(config: InputMapperConfig): void {
    this.config = config;
    for (const state of this.players.values()) {
      // The pointer is per-scene state and starts centred. The modes that carry
      // a calibration or an integrated pose are kept when still wanted.
      state.pointer = this.makePointer();
      state.swing = this.config.swing === true ? (state.swing ?? new SwingDetector()) : null;
      state.tilt = this.makeTilt() === null ? null : (state.tilt ?? this.makeTilt());
      state.fusion = this.config.fusion === false ? null : (state.fusion ?? this.makeFusion());
      state.stillness = this.makeStillness() === null ? null : (state.stillness ?? new Stillness());
      state.stroke = this.makeStroke();
    }
  }

  /**
   * How hard this player's hardest swing actually is.
   *
   * The same person's six hardest swings measured 297 to 1211 deg/s, so one
   * scale for everybody leaves some players permanently at full power and
   * others permanently at none (ARCHITECTURE.md D42).
   */
  setPowerScale(playerId: number, scale: PowerScale): void {
    this.stateFor(playerId).swing?.setPowerScale(scale);
  }

  /** Takes the next frame from this player as the tilt centre. */
  requestCalibration(playerId: number): void {
    this.stateFor(playerId).calibrationPending = true;
  }

  resetPointer(playerId: number): void {
    this.stateFor(playerId).pointer?.reset();
  }

  /** For the debug overlay, which shows raw and canonical side by side. */
  lastCanonical(playerId: number): CanonicalSensorFrame | null {
    return this.players.get(playerId)?.lastCanonical ?? null;
  }

  /** The fused pose the modes actually consumed, when fusion is enabled. */
  lastFused(playerId: number): CanonicalSensorFrame | null {
    return this.players.get(playerId)?.lastFused ?? null;
  }

  /** Whether this player's phone is still producing new sensor readings. */
  inputState(playerId: number): PlayerInputState {
    const state = this.players.get(playerId);
    return { sensorStalled: state?.stalled ?? false, motionSeq: state?.lastMotionSeq ?? 0 };
  }

  removePlayer(playerId: number): void {
    this.players.delete(playerId);
  }

  update(frame: SensorFrame): GameAction[] {
    const state = this.stateFor(frame.playerId);
    const actions: GameAction[] = [];

    // The stick is touch, not motion, so a stalled sensor must not freeze it:
    // it goes out on every frame, ahead of the edges it may be steering.
    if (this.config.stick === true) {
      actions.push({
        kind: 'stick',
        playerId: frame.playerId,
        x: frame.stickX,
        y: frame.stickY,
        wand: (frame.flags & SENSOR_FLAG.WAND) !== 0,
      });
    }

    // Buttons come from the touchscreen, not the motion sensor, so they are
    // still meaningful on a frame whose sensor reading is a repeat.
    for (const [name, bit] of BUTTON_ENTRIES) {
      const wasDown = (state.buttons & bit) !== 0;
      const isDown = (frame.buttons & bit) !== 0;
      if (wasDown === isDown) continue;
      actions.push({
        kind: isDown ? 'button_down' : 'button_up',
        playerId: frame.playerId,
        button: name,
      });
      // HOME re-centres the pointer; drift is expected and this is the cure.
      if (isDown && name === 'HOME') state.pointer?.reset();

      if (name === 'TRIGGER' && this.config.release === true) {
        if (isDown) {
          state.trigger = {
            at: frame.timestamp,
            yaw: 0,
            pitch: 0,
            roll: 0,
            peak: 0,
            peakAt: frame.timestamp,
          };
        } else if (state.trigger) {
          // The motion under way at the instant the ball left the hand. A
          // bowling delivery may never cross the swing threshold at all — one
          // of six recorded hard swings peaked at 297 deg/s — so this is a
          // measurement, not an inference (ARCHITECTURE.md D49).
          const held = state.trigger;
          const last = state.lastCanonical;
          actions.push({
            kind: 'release',
            playerId: frame.playerId,
            at: frame.timestamp,
            rate: last
              ? Math.hypot(
                  last.angularVelocity.yaw,
                  last.angularVelocity.pitch,
                  last.angularVelocity.roll,
                )
              : 0,
            rotation: { yaw: held.yaw, pitch: held.pitch, roll: held.roll },
            heldMs: Math.max(0, frame.timestamp - held.at),
            peakRate: held.peak,
            peakAgoMs: Math.max(0, frame.timestamp - held.peakAt),
          });
          state.trigger = null;
        }
      }
    }
    state.buttons = frame.buttons;

    // A repeated motionSeq means the phone sent a keep-alive carrying a reading
    // its sensors already produced. Integrating it would turn a dead sensor into
    // drift, and a frozen |a| sitting above the threshold into an endless train
    // of phantom swings, all while the stream still reads a healthy 60 Hz.
    const stale = state.lastMotionSeq !== null && frame.motionSeq === state.lastMotionSeq;
    state.stalled = stale;
    state.lastMotionSeq = frame.motionSeq;
    if (stale) return actions;

    const measured = normalize(frame, state.lastTimestamp, state.lastRate);
    // Bias is removed before anything integrates: a 0.44 deg/s yaw offset walks
    // the cursor half a screen in about a minute, and the measured drift on a
    // hand held still was already 0.0166 screen widths per second
    // (ARCHITECTURE.md D44).
    const corrected = state.bias.update(measured.angularVelocity, measured.dt);
    const canonical: CanonicalSensorFrame = {
      ...measured,
      angularVelocity: corrected,
      rateStep:
        measured.rateStep === undefined
          ? corrected
          : {
              yaw: measured.rateStep.yaw - (measured.angularVelocity.yaw - corrected.yaw),
              pitch: measured.rateStep.pitch - (measured.angularVelocity.pitch - corrected.pitch),
              roll: measured.rateStep.roll - (measured.angularVelocity.roll - corrected.roll),
            },
    };
    state.lastTimestamp = frame.timestamp;
    // The uncorrected rate, so the trapezoid step is built from like and like.
    state.lastRate = measured.angularVelocity;
    state.lastCanonical = canonical;

    // The trigger is held across many frames, so what it accumulates is the
    // delivery: how far the arm swung between grabbing and letting go.
    if (state.trigger) {
      const step = canonical.rateStep ?? canonical.angularVelocity;
      state.trigger.yaw += step.yaw * canonical.dt;
      state.trigger.pitch += step.pitch * canonical.dt;
      state.trigger.roll += step.roll * canonical.dt;
      // The delivery's real speed is its fastest moment, not whatever the arm
      // was doing on the frame the thumb came off the button (ARCHITECTURE.md D52).
      const rateNow = Math.hypot(
        canonical.angularVelocity.yaw,
        canonical.angularVelocity.pitch,
        canonical.angularVelocity.roll,
      );
      if (rateNow > state.trigger.peak) {
        state.trigger.peak = rateNow;
        state.trigger.peakAt = canonical.timestamp;
      }
    }

    if (state.stillness) {
      const reading = state.stillness.update(canonical.angularVelocity, canonical.dt);
      actions.push({
        kind: 'stillness',
        playerId: canonical.playerId,
        rate: reading.rate,
        rawRate: Math.hypot(
          canonical.angularVelocity.yaw,
          canonical.angularVelocity.pitch,
          canonical.angularVelocity.roll,
        ),
        still: reading.still,
        steadyMs: reading.steadyMs,
        // A phone that stopped sending is not a phone being held still, and
        // this is the only layer that can tell those apart.
        stalled: state.stalled,
      });
    }

    // Modes read the fused pose; the raw canonical one is kept for the overlay.
    const fused = state.fusion
      ? { ...canonical, orientation: state.fusion.update(canonical) }
      : canonical;
    state.lastFused = fused;

    if (state.calibrationPending && state.tilt) {
      state.tilt.calibrate(fused);
      state.calibrationPending = false;
    }

    if (state.pointer) {
      const { x, y } = state.pointer.update(fused);
      actions.push({ kind: 'pointer_move', playerId: canonical.playerId, x, y });
    }

    if (state.tilt) {
      const { x, y } = state.tilt.update(fused);
      actions.push({ kind: 'tilt', playerId: canonical.playerId, x, y });
    }

    if (this.config.pose === true) {
      actions.push({ kind: 'pose', playerId: canonical.playerId, up: canonical.up });
    }

    if (state.swing) {
      const swing = state.swing.update(fused);
      if (swing) actions.push({ kind: 'swing', ...swing });
    }

    if (state.stroke) {
      const stroke = state.stroke.update(fused);
      if (stroke) actions.push({ kind: 'stroke', ...stroke });
    }

    return actions;
  }
}
