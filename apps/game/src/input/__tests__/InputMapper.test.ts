import { describe, expect, it } from 'vitest';
import {
  BUTTON,
  SENSOR_FLAG,
  SENSOR_FRAME_VERSION,
  type SensorFrame,
} from '@phonemote/protocol';
import { InputMapper } from '../InputMapper.js';
import type { GameAction } from '../types.js';

/** Every frame from a live phone carries a new motion event counter. */
let motionSeq = 0;

function raw(overrides: Partial<SensorFrame> = {}): SensorFrame {
  motionSeq++;
  return {
    playerId: 1,
    seq: 0,
    timestamp: 0,
    orientation: { alpha: 90, beta: 0, gamma: -90 },
    rotationRate: { alpha: 0, beta: 0, gamma: 0 },
    acceleration: { x: 0, y: 0, z: 0 },
    buttons: 0,
    screenOrientation: 1,
    version: SENSOR_FRAME_VERSION,
    stickX: 0,
    stickY: 0,
    motionSeq,
    flags: SENSOR_FLAG.LINEAR_ACCEL | SENSOR_FLAG.ROTATION_RATE | SENSOR_FLAG.ORIENTATION,
    ...overrides,
  };
}

function kinds(actions: GameAction[]): string[] {
  return actions.map((action) => action.kind);
}

describe('button edges', () => {
  it('emits a down only on the transition', () => {
    const mapper = new InputMapper();
    expect(kinds(mapper.update(raw({ timestamp: 0 })))).toEqual([]);

    const pressed = mapper.update(raw({ timestamp: 16, buttons: BUTTON.A }));
    expect(pressed).toEqual([{ kind: 'button_down', playerId: 1, button: 'A' }]);

    // Still held: no repeat.
    expect(mapper.update(raw({ timestamp: 32, buttons: BUTTON.A }))).toEqual([]);

    const released = mapper.update(raw({ timestamp: 48, buttons: 0 }));
    expect(released).toEqual([{ kind: 'button_up', playerId: 1, button: 'A' }]);
  });

  it('handles several buttons at once', () => {
    const mapper = new InputMapper();
    mapper.update(raw());
    const actions = mapper.update(raw({ timestamp: 16, buttons: BUTTON.A | BUTTON.TRIGGER }));
    expect(actions).toHaveLength(2);
    expect(actions.map((a) => (a.kind === 'button_down' ? a.button : null)).sort()).toEqual([
      'A',
      'TRIGGER',
    ]);
  });

  it('keeps players independent', () => {
    const mapper = new InputMapper();
    mapper.update(raw({ playerId: 1 }));
    mapper.update(raw({ playerId: 2 }));

    const actions = mapper.update(raw({ playerId: 2, timestamp: 16, buttons: BUTTON.B }));
    expect(actions).toEqual([{ kind: 'button_down', playerId: 2, button: 'B' }]);
    expect(mapper.update(raw({ playerId: 1, timestamp: 16 }))).toEqual([]);
  });
});

describe('modes', () => {
  it('emits nothing but buttons when no mode is configured', () => {
    const mapper = new InputMapper();
    expect(kinds(mapper.update(raw()))).toEqual([]);
  });

  it('emits tilt when tilt is enabled', () => {
    const mapper = new InputMapper({ tilt: {} });
    const actions = mapper.update(raw());
    expect(kinds(actions)).toEqual(['tilt']);
  });

  it('emits pointer moves when the pointer is enabled', () => {
    const mapper = new InputMapper({ pointer: {} });
    expect(kinds(mapper.update(raw()))).toEqual(['pointer_move']);
  });

  it('re-centres the pointer on HOME', () => {
    const mapper = new InputMapper({ pointer: {} });
    mapper.update(raw({ timestamp: 0 }));
    for (let i = 1; i <= 60; i++) {
      mapper.update(raw({ timestamp: i * 16, rotationRate: { alpha: -60, beta: 0, gamma: 0 } }));
    }
    const moved = mapper.update(raw({ timestamp: 2000 }));
    const before = moved.find((a) => a.kind === 'pointer_move');
    expect(before?.kind === 'pointer_move' && before.x).toBeGreaterThan(0.5);

    const afterHome = mapper.update(raw({ timestamp: 2016, buttons: BUTTON.HOME }));
    const recentred = afterHome.find((a) => a.kind === 'pointer_move');
    expect(recentred?.kind === 'pointer_move' && recentred.x).toBe(0.5);
  });

  it('emits a swing when the phone is swept', () => {
    // Detection is on rotation now: an arm swing is a rotation, and |a| points
    // at the shoulder rather than along the travel.
    const mapper = new InputMapper({ swing: true });
    const actions: GameAction[] = [];
    // These frames are landscape, where canonical yaw is -rotationRate.alpha
    // (ARCHITECTURE.md 5.6).
    // Acceleration comes along for the ride because a rotation that moves the
    // phone nowhere is a turn, not a swing, and the detector vetoes it
    // (ARCHITECTURE.md D40). Real swings peaked at 32-60 m/s^2.
    const sweep = (t: number, rate: number): void => {
      actions.push(
        ...mapper.update(
          raw({
            timestamp: t,
            rotationRate: { alpha: -rate, beta: 0, gamma: 0 },
            acceleration: { x: 0, y: 0, z: (rate / 900) * 40 },
          }),
        ),
      );
    };
    // Ramp up, peak, fall away. The event lands on the frame where the rate has
    // clearly passed its peak, which is partway through this, not at the end.
    sweep(0, 0);
    sweep(16, 500);
    sweep(32, 900);
    sweep(48, 700);
    sweep(64, 0);
    sweep(80, 0);

    const swing = actions.find((action) => action.kind === 'swing');
    expect(swing).toBeDefined();
    if (swing?.kind !== 'swing') return;
    expect(swing.strength).toBe(1);
    expect(swing.direction8).toBe('E');
    expect(swing.playerId).toBe(1);
  });

  it('centres tilt on calibration', () => {
    const mapper = new InputMapper({ tilt: {} });
    // Held 20 degrees rolled to the right the whole time.
    const tilted = raw({ orientation: { alpha: 90, beta: 20, gamma: -90 } });

    const before = mapper.update(tilted);
    expect(before[0]?.kind === 'tilt' && before[0].x).toBeGreaterThan(0.3);

    mapper.requestCalibration(1);
    // A new reading, not a repeat: a stalled frame would be frozen, not centred.
    const after = mapper.update({ ...tilted, timestamp: 16, motionSeq: tilted.motionSeq + 1 });
    expect(after[0]?.kind === 'tilt' && after[0].x).toBe(0);
  });
});

describe('a stalled sensor', () => {
  it('freezes the modes but still reports buttons', () => {
    const mapper = new InputMapper({ pointer: {}, tilt: {}, swing: true });
    mapper.update(raw({ timestamp: 0 }));
    const moving = mapper.update(
      raw({ timestamp: 16, rotationRate: { alpha: -60, beta: 0, gamma: 0 } }),
    );
    const before = moving.find((action) => action.kind === 'pointer_move');
    expect(before?.kind === 'pointer_move' && before.x).toBeGreaterThan(0.5);

    // The phone keeps sending, but its sensors have stopped: same motionSeq.
    const frozen = mapper.update({
      ...raw({ timestamp: 200, rotationRate: { alpha: -60, beta: 0, gamma: 0 } }),
      motionSeq: mapper.inputState(1).motionSeq,
    });

    expect(mapper.inputState(1).sensorStalled).toBe(true);
    expect(frozen.some((action) => action.kind === 'pointer_move')).toBe(false);
    expect(frozen.some((action) => action.kind === 'tilt')).toBe(false);
  });

  it('lets a button through while the sensor is stalled', () => {
    const mapper = new InputMapper({ pointer: {} });
    mapper.update(raw());
    const stalledSeq = mapper.inputState(1).motionSeq;

    const actions = mapper.update({ ...raw({ buttons: BUTTON.A }), motionSeq: stalledSeq });
    expect(actions).toEqual([{ kind: 'button_down', playerId: 1, button: 'A' }]);
  });

  it('emits no phantom swing from a frozen acceleration above the threshold', () => {
    const mapper = new InputMapper({ swing: true });
    const held = { x: 0, y: 0, z: -60 };
    mapper.update(raw({ timestamp: 0, acceleration: held }));
    const stuckSeq = mapper.inputState(1).motionSeq;

    // 5 seconds of a phone insisting it is being swung, without a new reading.
    for (let t = 16; t < 5000; t += 16) {
      const actions = mapper.update({
        ...raw({ timestamp: t, acceleration: held }),
        motionSeq: stuckSeq,
      });
      expect(actions.some((action) => action.kind === 'swing')).toBe(false);
    }
  });

  it('picks up again once the sensor resumes', () => {
    const mapper = new InputMapper({ tilt: {} });
    mapper.update(raw({ timestamp: 0 }));
    const stalledSeq = mapper.inputState(1).motionSeq;
    mapper.update({ ...raw({ timestamp: 100 }), motionSeq: stalledSeq });
    expect(mapper.inputState(1).sensorStalled).toBe(true);

    const resumed = mapper.update(raw({ timestamp: 200 }));
    expect(mapper.inputState(1).sensorStalled).toBe(false);
    expect(resumed.some((action) => action.kind === 'tilt')).toBe(true);
  });
});

describe('changing modes between scenes', () => {
  it('keeps the tilt calibration', () => {
    const mapper = new InputMapper({ tilt: {} });
    const tilted = raw({ orientation: { alpha: 90, beta: 20, gamma: -90 } });
    mapper.update(tilted);
    mapper.requestCalibration(1);
    mapper.update({ ...tilted, motionSeq: motionSeq + 1, timestamp: 16 });

    // The next scene wants swings as well; the calibration must survive it.
    mapper.setConfig({ tilt: {}, swing: true });
    const after = mapper.update({ ...tilted, motionSeq: motionSeq + 2, timestamp: 32 });
    const tilt = after.find((action) => action.kind === 'tilt');
    expect(tilt?.kind === 'tilt' && tilt.x).toBe(0);
  });

  it('drops a mode the new scene does not want', () => {
    const mapper = new InputMapper({ pointer: {}, tilt: {} });
    mapper.update(raw());
    mapper.setConfig({ swing: true });

    const actions = mapper.update(raw({ timestamp: 16 }));
    expect(actions.some((action) => action.kind === 'pointer_move')).toBe(false);
    expect(actions.some((action) => action.kind === 'tilt')).toBe(false);
  });
});

describe('canonical snapshot', () => {
  it('exposes the last canonical frame for the debug overlay', () => {
    const mapper = new InputMapper();
    expect(mapper.lastCanonical(1)).toBeNull();
    // Landscape: pitch is -rotationRate.beta.
    mapper.update(raw({ rotationRate: { alpha: 0, beta: -10, gamma: 0 } }));
    expect(mapper.lastCanonical(1)?.angularVelocity.pitch).toBeCloseTo(10, 6);
  });

  it('drops state when a player leaves', () => {
    const mapper = new InputMapper();
    mapper.update(raw({ buttons: BUTTON.A }));
    mapper.removePlayer(1);
    // A fresh join must not inherit the old button state.
    expect(mapper.update(raw({ buttons: BUTTON.A }))).toEqual([
      { kind: 'button_down', playerId: 1, button: 'A' },
    ]);
  });
});

describe('letting go of the trigger', () => {
  it('reports the motion that was under way at that instant', () => {
    // Bowling needs the moment the ball leaves the hand. Inferring it from the
    // rate curve is an estimate with a 50 ms error bar, and a gentle delivery
    // may never cross the swing threshold at all (ARCHITECTURE.md D49).
    const mapper = new InputMapper({ release: true });
    const actions: GameAction[] = [];
    actions.push(...mapper.update(raw({ timestamp: 0, buttons: BUTTON.TRIGGER })));
    for (let i = 1; i <= 6; i++) {
      actions.push(
        ...mapper.update(
          raw({
            timestamp: i * 16,
            buttons: BUTTON.TRIGGER,
            rotationRate: { alpha: 300, beta: 0, gamma: 0 },
          }),
        ),
      );
    }
    actions.push(...mapper.update(raw({ timestamp: 112, buttons: 0 })));

    const release = actions.find((action) => action.kind === 'release');
    expect(release).toBeDefined();
    if (release?.kind !== 'release') return;
    expect(release.rate).toBeGreaterThan(200);
    expect(release.heldMs).toBeCloseTo(112, 0);
    // Six steps of 16 ms at 300 deg/s about the phone's x axis, which in this
    // landscape frame is canonical yaw (ARCHITECTURE.md 5.6).
    expect(Math.abs(release.rotation.yaw)).toBeGreaterThan(20);
    expect(Math.abs(release.rotation.pitch)).toBeLessThan(1);
  });

  it('says nothing about the trigger unless a game asked', () => {
    const mapper = new InputMapper({});
    const actions = [
      ...mapper.update(raw({ timestamp: 0, buttons: BUTTON.TRIGGER })),
      ...mapper.update(raw({ timestamp: 32, buttons: 0 })),
    ];
    expect(kinds(actions)).not.toContain('release');
  });
});

describe('how still the phone is being held', () => {
  it('separates a hand at rest from a phone that stopped sending', () => {
    // Measured: a hand trying to hold still averages 3.3 deg/s. A stalled phone
    // reads 0 forever, and a game that judges stillness must not reward that.
    const mapper = new InputMapper({ stillness: true });
    let last: GameAction | undefined;
    for (let i = 0; i < 40; i++) {
      const actions = mapper.update(
        raw({ timestamp: i * 16, rotationRate: { alpha: 2, beta: -1, gamma: 1 } }),
      );
      last = actions.find((action) => action.kind === 'stillness') ?? last;
    }
    expect(last?.kind).toBe('stillness');
    if (last?.kind !== 'stillness') return;
    expect(last.still).toBe(true);
    expect(last.steadyMs).toBeGreaterThan(300);
    expect(last.stalled).toBe(false);
  });

  it('breaks the hold when the phone is actually moved', () => {
    const mapper = new InputMapper({ stillness: true });
    for (let i = 0; i < 40; i++) {
      mapper.update(raw({ timestamp: i * 16, rotationRate: { alpha: 1, beta: 0, gamma: 0 } }));
    }
    let last: GameAction | undefined;
    for (let i = 40; i < 60; i++) {
      const actions = mapper.update(
        raw({ timestamp: i * 16, rotationRate: { alpha: 120, beta: 0, gamma: 0 } }),
      );
      last = actions.find((action) => action.kind === 'stillness') ?? last;
    }
    if (last?.kind !== 'stillness') throw new Error('no stillness action');
    expect(last.still).toBe(false);
    expect(last.steadyMs).toBe(0);
  });
});

describe('the fastest moment of a delivery', () => {
  it('reports the swing peak even when the thumb lifts after the arm has slowed', () => {
    // The release instant alone rolled a hard swing let go just past its peak
    // as a weak ball, which is why bowling did not feel like a swing
    // (ARCHITECTURE.md D52).
    const mapper = new InputMapper({ release: true });
    const actions: GameAction[] = [];
    actions.push(...mapper.update(raw({ timestamp: 0, buttons: BUTTON.TRIGGER })));
    const profile = [150, 420, 900, 610, 240, 60];
    profile.forEach((rate, index) => {
      actions.push(
        ...mapper.update(
          raw({
            timestamp: (index + 1) * 50,
            buttons: BUTTON.TRIGGER,
            rotationRate: { alpha: rate, beta: 0, gamma: 0 },
          }),
        ),
      );
    });
    actions.push(...mapper.update(raw({ timestamp: 350, buttons: 0 })));

    const release = actions.find((action) => action.kind === 'release');
    if (release?.kind !== 'release') throw new Error('no release');
    expect(release.rate).toBeLessThan(100);
    expect(release.peakRate).toBeGreaterThan(850);
    // The 900 deg/s frame was stamped 150 ms; the release came at 350.
    expect(release.peakAgoMs).toBeCloseTo(200, 0);
  });

  it('carries the unsmoothed rate every frame, for a meter that follows the arm', () => {
    const mapper = new InputMapper({ stillness: true });
    mapper.update(raw({ timestamp: 0 }));
    const actions = mapper.update(
      raw({ timestamp: 50, rotationRate: { alpha: 700, beta: 0, gamma: 0 } }),
    );
    const reading = actions.find((action) => action.kind === 'stillness');
    if (reading?.kind !== 'stillness') throw new Error('no stillness');
    // The smoothed rate lags by its 300 ms time constant; the raw one does not.
    expect(reading.rawRate).toBeGreaterThan(650);
    expect(reading.rate).toBeLessThan(reading.rawRate);
  });
});

describe('thumb stick', () => {
  const stickOf = (actions: ReturnType<InputMapper['update']>) =>
    actions.filter((action) => action.kind === 'stick');

  it('is silent unless asked for', () => {
    expect(stickOf(new InputMapper().update(raw({ stickX: 1 })))).toEqual([]);
  });

  it('reports on fresh and repeated motionSeq, before the button edges', () => {
    const mapper = new InputMapper({ stick: true });
    mapper.update({ ...raw({ stickX: 0.5 }), motionSeq: 7 });
    const actions = mapper.update({
      ...raw({ stickX: -1, stickY: 0.25, buttons: BUTTON.A, flags: SENSOR_FLAG.WAND }),
      motionSeq: 7,
    });
    expect(actions.map((action) => action.kind)).toEqual(['stick', 'button_down']);
    expect(actions[0]).toEqual({ kind: 'stick', playerId: 1, x: -1, y: 0.25, wand: true });
  });
});
