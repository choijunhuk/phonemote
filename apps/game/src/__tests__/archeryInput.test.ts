import { BUTTON, SENSOR_FLAG, SENSOR_FRAME_VERSION } from '@phonemote/protocol';
import { describe, expect, it } from 'vitest';
import { gameByKey } from '../games.js';
import { InputMapper } from '../input/InputMapper.js';

/**
 * The rules take the left-right of a shot from how far the phone turned while
 * the string was back. That only reaches them if the registry asks for it.
 */
describe('archery hears the phone turn while the string is back', () => {
  /** Draw, turn at `rate` deg/s for a tenth of a second, let go. */
  function yawAt(input: ConstructorParameters<typeof InputMapper>[0], rate: number): number | undefined {
    const mapper = new InputMapper(input);
    let yaw: number | undefined;
    for (let i = 0; i <= 7; i += 1) {
      const actions = mapper.update({
        playerId: 1, seq: i, timestamp: i * 16, motionSeq: i + 1, version: SENSOR_FRAME_VERSION,
        orientation: { alpha: 90, beta: 0, gamma: -90 }, screenOrientation: 1,
        rotationRate: { alpha: i === 0 || i === 7 ? 0 : rate, beta: 0, gamma: 0 },
        acceleration: { x: 0, y: 0, z: 0 }, stickX: 0, stickY: 0,
        buttons: i === 7 ? 0 : BUTTON.TRIGGER,
        flags: SENSOR_FLAG.ORIENTATION | SENSOR_FLAG.ROTATION_RATE | SENSOR_FLAG.LINEAR_ACCEL,
      });
      for (const action of actions) if (action.kind === 'release') yaw = action.rotation.yaw;
    }
    return yaw;
  }

  it.each(gameByKey('archery')!.modes.map((mode) => [mode.key, mode.input] as const))('in %s', (_, input) => {
    const [one, other] = [yawAt(input, 60), yawAt(input, -60)];
    expect(one, 'no measured release reached the game').toBeDefined();
    expect(Math.abs(one!)).toBeGreaterThan(3);
    expect(Math.sign(one!)).toBe(-Math.sign(other!));
  });
});
