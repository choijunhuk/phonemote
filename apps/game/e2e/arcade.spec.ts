import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * A phone playing the two arcade games, end to end: the pad the game asks for
 * appears on the phone, and what the thumb and the wrist do there reaches the
 * toy on the screen (ARCHITECTURE.md D65, D67).
 *
 * The steering is the point. Which way the phone turns goes through the sensor
 * event, the wire, the canonical axes and the wheel's own arithmetic, and one
 * wrong sign anywhere drives everybody into the wall.
 */

interface KartState {
  readonly screen: string;
  readonly phase: string | null;
  readonly step: string | null;
  /** People whose own phone is at the wheel right now. */
  readonly driving: readonly number[];
  readonly karts: ReadonlyArray<{ readonly id: number; readonly steer: number; readonly drift: number }>;
}
interface BrawlState {
  readonly screen: string;
  readonly phase: string | null;
  readonly fighters: ReadonlyArray<{ readonly id: number; readonly x: number; readonly action: string }>;
}
interface Handle {
  readonly game: {
    readonly scene: {
      getScene(key: string): {
        scene: { start(key: string, data: object): void };
        debugState?(): unknown;
      };
    };
  };
  readonly session: {
    readonly players: ReadonlyArray<{ readonly id: number; readonly name: string }>;
    readonly room: { roomCode: string; controllerUrl: string } | null;
    configureInput(config: unknown): void;
  };
}
type TestWindow = Window & { phonemote?: Handle; e2eTilt?: { beta: number; gamma: number } };

const PORTRAIT = { beta: 90, gamma: 0 };

async function pair(context: BrowserContext): Promise<{ game: Page; phone: Page; problems: string[] }> {
  const problems: string[] = [];
  const watch = (page: Page, who: string): void => {
    page.on('pageerror', (error) => problems.push(`${who} page error: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`${who} console error: ${message.text()}`);
    });
  };
  const game = await context.newPage();
  watch(game, 'game');
  await game.goto('./?signal=local');
  const url = await game
    .waitForFunction(() => (window as TestWindow).phonemote?.session.room?.controllerUrl)
    .then((handle) => handle.jsonValue());
  if (typeof url !== 'string') throw new Error('the room never got a controller URL');

  const phone = await context.newPage();
  watch(phone, 'phone');
  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.goto(url);
  await phone.locator('input.name').fill('Thumb');
  await phone.locator('button.start').click();
  await expect(phone.locator('.status')).toContainText('연결됨', { timeout: 20_000 });
  await phone.evaluate((start) => {
    const w = window as TestWindow;
    w.e2eTilt = start;
    window.setInterval(() => {
      window.dispatchEvent(
        new DeviceMotionEvent('devicemotion', {
          acceleration: { x: 0, y: 0, z: 0 },
          accelerationIncludingGravity: { x: 0, y: 9.8, z: 0 },
          rotationRate: { alpha: 0, beta: 0, gamma: 0 },
          interval: 16,
        }),
      );
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, ...w.e2eTilt }));
    }, 16);
  }, PORTRAIT);
  return { game, phone, problems };
}

async function start(game: Page, key: string, mode: string, input: object): Promise<void> {
  await game.bringToFront();
  await game.evaluate(
    ([gameKey, modeKey, config]) => {
      const handle = (window as TestWindow).phonemote;
      if (!handle) throw new Error('the page handle is missing');
      handle.session.configureInput(config);
      handle.game.scene.getScene('lobby').scene.start(gameKey, { mode: modeKey });
    },
    [key, mode, input] as const,
  );
}

function stateOf<T>(game: Page, key: string): Promise<T> {
  return game.evaluate(
    (wanted) => (window as TestWindow).phonemote?.game.scene.getScene(wanted).debugState?.() as T,
    key,
  );
}

const tilt = (phone: Page, pose: { beta: number; gamma: number }): Promise<void> =>
  phone.evaluate((next) => {
    (window as TestWindow).e2eTilt = next;
  }, pose);

/** Hold a pad button long enough for a frame to carry it. */
async function tap(phone: Page, button: string): Promise<void> {
  const pad = phone.locator(`.pad-button.pad-${button}`);
  await pad.dispatchEvent('pointerdown', { pointerId: 7, isPrimary: true });
  await phone.waitForTimeout(80);
  await pad.dispatchEvent('pointerup', { pointerId: 7, isPrimary: true });
}

test('a phone turned like a wheel steers the kart the same way', async ({ context }) => {
  test.setTimeout(120_000);
  const { game, phone, problems } = await pair(context);
  await start(game, 'kart', 'practice', { stick: true, pose: true });
  const kart = (): Promise<KartState> => stateOf<KartState>(game, 'kart');
  await expect.poll(async () => (await kart()).screen, { timeout: 60_000 }).toBe('select');

  // The game asked for the action pad, and Wii style turns it into a wheel.
  await expect(phone.locator('.action')).toBeVisible();
  await phone.locator('.action-chip', { hasText: 'Wii' }).click();
  await expect(phone.locator('.action')).toHaveAttribute('data-layout', 'wheel');

  // Sideways and level: the right edge down, the top edge pointing right.
  await tilt(phone, { beta: 0, gamma: 89 });
  await phone.waitForTimeout(300);
  await tap(phone, 'a');
  await expect.poll(async () => (await kart()).step).toBe('track');
  await tap(phone, 'a');
  await expect.poll(async () => (await kart()).phase, { timeout: 30_000 }).toBe('race');

  const steer = async (): Promise<number> => (await kart()).karts[0]?.steer ?? Number.NaN;
  // Clockwise from there, the top edge goes down.
  await tilt(phone, { beta: -40, gamma: 89 });
  await expect.poll(steer, { timeout: 10_000 }).toBeGreaterThan(0.3);
  await tilt(phone, { beta: 40, gamma: 89 });
  await expect.poll(steer, { timeout: 10_000 }).toBeLessThan(-0.3);
  await tilt(phone, { beta: 0, gamma: 89 });
  await expect.poll(async () => Math.abs(await steer()), { timeout: 10_000 }).toBeLessThan(0.1);

  // Held the other way up it still steers the way it is turned.
  await tilt(phone, { beta: 0, gamma: -89 });
  await phone.waitForTimeout(300);
  await tilt(phone, { beta: 40, gamma: -89 });
  await expect.poll(steer, { timeout: 10_000 }).toBeGreaterThan(0.3);

  // Rotation lock keeps the page upright: the pad is drawn whichever way the phone is held.
  await phone.setViewportSize({ width: 390, height: 844 });
  const pad = phone.locator('.action');
  const drift = phone.locator('.pad-button.pad-trigger');
  await expect(pad).not.toHaveAttribute('data-flipped');
  await expect.poll(async () => ((await drift.boundingBox())?.y ?? 0) > 422).toBe(true);
  await tilt(phone, { beta: 0, gamma: 89 });
  await expect(pad).toHaveAttribute('data-flipped');
  await expect.poll(async () => ((await drift.boundingBox())?.y ?? 999) < 422).toBe(true);

  // A phone that goes quiet without hanging up does not leave the wheel as it was.
  const [me] = (await kart()).driving;
  expect(me).toBeDefined();
  const stuck = phone.evaluate(() => {
    const end = performance.now() + 4000;
    while (performance.now() < end);
  });
  await expect.poll(async () => (await kart()).driving, { timeout: 4000 }).toEqual([]);
  await stuck;
  await expect.poll(async () => (await kart()).driving, { timeout: 10_000 }).toEqual([me]);

  expect(problems).toEqual([]);
});

test('the thumb stick walks a brawler and its buttons fight', async ({ context }) => {
  test.setTimeout(120_000);
  const { game, phone, problems } = await pair(context);
  await start(game, 'brawl', 'practice', { stick: true, swing: true });
  const brawl = (): Promise<BrawlState> => stateOf<BrawlState>(game, 'brawl');
  await expect.poll(async () => (await brawl()).screen, { timeout: 60_000 }).toBe('select');

  await expect(phone.locator('.action')).toHaveAttribute('data-layout', 'switch');
  await tap(phone, 'a');
  await expect.poll(async () => (await brawl()).phase, { timeout: 30_000 }).toBe('fight');

  const me = async (): Promise<BrawlState['fighters'][number]> => {
    const fighter = (await brawl()).fighters.find((other) => other.id > 0);
    if (!fighter) throw new Error('the player is not in the fight');
    return fighter;
  };
  const before = (await me()).x;
  const stick = phone.locator('.action-stick');
  const box = await stick.boundingBox();
  if (!box) throw new Error('the stick is not on the screen');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await stick.dispatchEvent('pointerdown', { pointerId: 3, clientX: x, clientY: y });
  await stick.dispatchEvent('pointermove', { pointerId: 3, clientX: x + 70, clientY: y });
  await expect.poll(async () => (await me()).x - before, { timeout: 10_000 }).toBeGreaterThan(1);
  await stick.dispatchEvent('pointerup', { pointerId: 3, clientX: x + 70, clientY: y });

  const trigger = phone.locator('.pad-button.pad-trigger');
  await trigger.dispatchEvent('pointerdown', { pointerId: 9 });
  await expect.poll(async () => (await me()).action, { timeout: 10_000 }).toBe('charge');
  await trigger.dispatchEvent('pointerup', { pointerId: 9 });
  await expect.poll(async () => (await me()).action, { timeout: 10_000 }).not.toBe('charge');

  expect(problems).toEqual([]);
});
