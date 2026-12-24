import { expect, test, type Page } from '@playwright/test';
import { GAMES } from '../src/games.ts';
import { columnsFor, moveFocus } from '../src/scenes/lobbyLayout.ts';

/**
 * Every game, in every mode, played by keyboard stand-ins for thirty seconds of
 * game time, in a real browser, against the build that gets deployed (D57).
 * `?signal=local` keeps the page off the public signaling server.
 *
 * The unit tests cover each game's rules as pure state machines, and none of
 * them runs a scene. What breaks in a scene — a text object touched after
 * shutdown, a tween on a destroyed sprite, a NaN reaching the renderer — only
 * shows up when the scene really runs. This is that run, for all of them.
 *
 * The game loop is put to sleep and stepped by hand on a synthetic clock, the
 * way the browser walkthrough always was (ARCHITECTURE.md 8): thirty seconds of
 * play takes a fraction of that, and the same keys land on the same frames
 * every time.
 */

const FRAME_MS = 1000 / 60;
const EARLY_SECONDS = 5;
const TOTAL_SECONDS = 30;
/**
 * Draw one frame in this many. Headless Chromium renders WebGL in software, and
 * a frame of three.js costs it a tenth of a second and more, most of all with
 * the screen split. Two a second still draws every phase of a game.
 */
const RENDER_EVERY = 30;
const SCREENS = 'dist/e2e-screens';

/** Swing, A, lean left, lean right, trigger — for each keyboard stand-in. */
const PLAYER_KEYS: ReadonlyArray<readonly [string, string, string, string, string]> = [
  [' ', 'z', 'ArrowLeft', 'ArrowRight', 'c'],
  ['q', 'e', 'a', 'd', 'f'],
  ['u', 'o', 'j', 'l', ';'],
  ['5', '7', '4', '6', '1'],
];

/** The slice of the page's handle (src/main.ts) that this test touches. */
interface Handle {
  readonly game: {
    readonly isBooted: boolean;
    readonly loop: { sleep(): void };
    readonly events: { emit(event: string, ...args: unknown[]): void };
    step(time: number, delta: number): void;
    readonly scene: {
      isProcessing: boolean;
      update(time: number, delta: number): void;
      isActive(key: string): boolean;
      getScene(key: string): {
        scene: { start(key: string, data: object): void };
        debugState?(): unknown;
        /** A game that has loaded (LayerScene). */
        readonly playing?: boolean;
      };
    };
  };
  readonly session: {
    readonly players: readonly unknown[];
    readonly room: { roomCode: string } | null;
    readonly lastError: { message: string } | null;
    configureInput(config: unknown): void;
  };
}

/** The keyboard stand-ins' hand crank (src/dev/FakeController.ts). */
interface FakeHandle {
  tick(now: number): void;
  press(key: string): void;
  release(key: string): void;
}

interface DriverState {
  now: number;
  frame: number;
  reached: boolean;
  /** The game finished and went back to the lobby by itself. */
  left: boolean;
}

type TestWindow = Window & {
  phonemote?: Handle;
  phonemoteFake?: FakeHandle;
  e2e?: DriverState;
};

/** Page errors and console errors, collected for one assertion at the end. */
function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
  });
  return problems;
}

async function waitForLobby(page: Page, players: number): Promise<void> {
  await page.waitForFunction((count) => {
    const handle = (window as TestWindow).phonemote;
    return (
      handle !== undefined &&
      handle.game.isBooted &&
      handle.game.scene.isActive('lobby') &&
      handle.session.players.length === count
    );
  }, players);
}

interface Played {
  reached: boolean;
  left: boolean;
  error: string | null;
  /** Frames not played: the A of a rematch reloads the game, and that takes real time. */
  rest: number;
}

/** Step the game and the stand-ins together, pressing keys like a rough player. */
async function play(page: Page, seconds: number, gameKey: string, players: number): Promise<Played> {
  let result = await stretch(page, Math.round(seconds * 60), gameKey, players);
  while (result.rest > 0) {
    await waitUntilLoaded(page, gameKey, players);
    result = await stretch(page, result.rest, gameKey, players);
  }
  return result;
}

async function stretch(page: Page, count: number, gameKey: string, players: number): Promise<Played> {
  return page.evaluate(
    ({ frames, frameMs, renderEvery, key, keys }) => {
      const w = window as TestWindow;
      const handle = w.phonemote;
      const fake = w.phonemoteFake;
      const state = w.e2e;
      if (!handle || !fake || !state) throw new Error('the page handles are missing');
      const game = handle.game;

      // Phaser's Game.step with the drawing left out: the same events, in the
      // same order, around the same scene update.
      const update = (time: number, delta: number): void => {
        game.events.emit('prestep', time, delta);
        game.events.emit('step', time, delta);
        game.scene.update(time, delta);
        game.events.emit('poststep', time, delta);
        game.scene.isProcessing = false;
      };

      let n = 0;
      for (; n < frames && !state.left; n++) {
        const scene = game.scene.getScene(key) as unknown as { playing?: boolean };
        if (state.reached && game.scene.isActive(key) && scene.playing === false) break;
        const frame = state.frame++;
        keys.forEach(([swing, a, left, right, trigger], index) => {
          // Out of step with each other, the way people are.
          const t = frame + index * 23;
          if (t % 90 === 0) fake.press(swing);
          else if (t % 90 === 6) fake.release(swing);
          if (t % 120 === 30) fake.press(a);
          else if (t % 120 === 34) fake.release(a);
          if (t % 240 === 60) fake.press(left);
          else if (t % 240 === 90) fake.release(left);
          if (t % 240 === 150) fake.press(right);
          else if (t % 240 === 180) fake.release(right);
          if (t % 300 === 200) fake.press(trigger);
          else if (t % 300 === 204) fake.release(trigger);
        });
        fake.tick(state.now);
        // The last frame of a stretch is always drawn: a screenshot follows it.
        if (frame % renderEvery === 0 || n === frames - 1) game.step(state.now, frameMs);
        else update(state.now, frameMs);
        state.now += frameMs;
        if (game.scene.isActive(key)) state.reached = true;
        // A finished game returns to the lobby, and the A this player keeps
        // pressing would then launch whatever the lobby has focused.
        else if (state.reached && game.scene.isActive('lobby')) state.left = true;
      }
      return {
        reached: state.reached,
        left: state.left,
        error: handle.session.lastError?.message ?? null,
        rest: state.left ? 0 : frames - n,
      };
    },
    {
      frames: count,
      frameMs: FRAME_MS,
      renderEvery: RENDER_EVERY,
      key: gameKey,
      keys: PLAYER_KEYS.slice(0, players),
    },
  );
}

test('the page opens a room with a code and needs no server of its own', async ({ page }) => {
  const problems = watchForProblems(page);
  const sockets: string[] = [];
  page.on('websocket', (socket) => sockets.push(socket.url()));

  await page.goto('./?signal=local');
  await expect(page.locator('.web-banner')).toContainText('scan the QR code');
  await waitForLobby(page, 0);
  await page.waitForFunction(
    () => /^[A-Z0-9]{4}$/.test((window as TestWindow).phonemote?.session.room?.roomCode ?? ''),
  );
  await page.screenshot({ path: `${SCREENS}/lobby.png` });

  expect(sockets).toEqual([]);
  expect(problems).toEqual([]);
});

test('N in the lobby seats keyboard players in the room', async ({ page }) => {
  const problems = watchForProblems(page);
  await page.goto('./?signal=local');
  await waitForLobby(page, 0);
  await page.keyboard.press('n');
  await waitForLobby(page, 1);
  await page.keyboard.press('n');
  await waitForLobby(page, 2);
  expect(problems).toEqual([]);
});

test('the arrow keys reach a game outside the first column', async ({ page }) => {
  // Left and right change the mode, so down is the only way across the grid.
  // It used to circle the first column, and a game in the middle of the grid
  // could not be started from the keyboard at all.
  const problems = watchForProblems(page);
  await page.goto('./?signal=local');
  await waitForLobby(page, 0);
  // The loop is stepped by hand, as in every other test here, and each key gets
  // frames of its own: Phaser reads one press of a key per frame, so presses
  // queued inside a single frame would count as one.
  await page.evaluate(() => {
    const w = window as TestWindow;
    w.phonemote?.game.loop.sleep();
    w.e2e = { now: performance.now(), frame: 0, reached: false, left: false };
  });
  const press = async (key: string): Promise<void> => {
    await page.keyboard.press(key);
    await page.evaluate((frameMs) => {
      const w = window as TestWindow;
      const game = w.phonemote?.game;
      const state = w.e2e;
      if (!game || !state) throw new Error('the page handles are missing');
      for (let frame = 0; frame < 3; frame++) {
        game.step(state.now, frameMs);
        state.now += frameMs;
      }
    }, FRAME_MS);
  };
  // Which games sit outside the first column depends on how many there are, so
  // both the game and the number of presses come from the lobby's own tables.
  const columns = columnsFor(GAMES.length);
  const target = GAMES.findIndex(
    (game, index) => index > columns && index % columns !== 0 && !game.calibration,
  );
  const wanted = GAMES[target];
  if (!wanted) throw new Error('no game outside the first column starts without calibration');
  let presses = 0;
  for (let at = 0; at !== target; at = moveFocus(at, GAMES.length, columns, 'down')) presses++;
  for (let count = 0; count < presses; count++) await press('ArrowDown');
  await press('Enter');
  const active = await page.evaluate(
    (key) => (window as TestWindow).phonemote?.game.scene.isActive(key),
    wanted.key,
  );
  expect(active, `${presses} presses of down and Enter should start ${wanted.title}`).toBe(true);
  expect(problems).toEqual([]);
});

test('a recorded phone trace replays from beside the page', async ({ page }) => {
  const problems = watchForProblems(page);
  await page.goto('./?signal=local&replay=real-swing.pmtrace');
  await waitForLobby(page, 1);
  expect(problems).toEqual([]);
});

/** Games that start by letting everybody choose a toy. */
const SELECTS: readonly string[] = ['brawl', 'kart', 'party'];

function screenOf(page: Page, key: string): Promise<unknown> {
  return page.evaluate((wanted) => {
    const scene = (window as TestWindow).phonemote?.game.scene.getScene(wanted);
    return (scene?.debugState?.() as { screen?: string } | undefined)?.screen;
  }, key);
}

/** The 3D loads over the network, in real time whatever the stepped clock says. */
async function waitUntilLoaded(page: Page, key: string, players: number): Promise<void> {
  // Past the scene change, and past the aiming screen where there is one.
  const active = (): Promise<boolean> =>
    page.evaluate((wanted) => (window as TestWindow).phonemote?.game.scene.isActive(wanted) ?? false, key);
  for (let waited = 0; waited < 12 && !(await active()); waited += 0.5) await play(page, waited === 0 ? 0.1 : 0.5, key, players);
  await expect
    .poll(() => page.evaluate((wanted) => (window as TestWindow).phonemote?.game.scene.getScene(wanted).playing, key), {
      message: `${key} never finished loading`,
      timeout: 60_000,
    })
    .toBe(true);
}

test('a race keeps its speed on a machine that manages ten frames a second', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watchForProblems(page);
  await page.goto('./?signal=local&fake=1');
  await waitForLobby(page, 1);
  await page.evaluate(() => {
    const w = window as TestWindow;
    const handle = w.phonemote;
    if (!handle) throw new Error('the page handle is missing');
    handle.game.loop.sleep();
    handle.game.scene.getScene('lobby').scene.start('kart', { mode: 'practice' });
    w.e2e = { now: performance.now(), frame: 0, reached: false, left: false };
  });
  await waitUntilLoaded(page, 'kart', 1);
  expect(await screenOf(page, 'kart')).toBe('select');
  await play(page, 10, 'kart', 1);
  const ticks = await page.evaluate(() => {
    const w = window as TestWindow;
    const [handle, state] = [w.phonemote, w.e2e];
    if (!handle || !state) throw new Error('the page handles are missing');
    const { scene } = handle.game;
    const tick = (): number => (scene.getScene('kart').debugState?.() as { tick: number }).tick;
    const before = tick();
    for (let n = 0; n < 40; n++) {
      state.now += 100;
      scene.update(state.now, 100);
      scene.isProcessing = false;
    }
    return { before, passed: tick() - before };
  });
  expect(ticks.before, 'the race should be on').toBeGreaterThan(0);
  // Four seconds, sixty ticks each.
  expect(Math.abs(ticks.passed - 240)).toBeLessThan(8);
  expect(problems).toEqual([]);
});

for (const hz of [60, 120]) {
  test(`a game nobody is in goes back to the lobby at ${hz} frames a second`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('./?signal=local');
    await waitForLobby(page, 0);
    await page.evaluate(() => (window as TestWindow).phonemote?.game.scene.getScene('lobby').scene.start('party', { mode: 'versus' }));
    await page.waitForFunction(() => (window as TestWindow).phonemote?.game.scene.getScene('party').playing);
    const seconds = await page.evaluate((frameMs) => {
      const handle = (window as TestWindow).phonemote;
      if (!handle) throw new Error('the page handle is missing');
      const { loop, scene } = handle.game;
      loop.sleep();
      let now = performance.now();
      const from = now;
      while (!scene.isActive('lobby') && now - from < 90_000) {
        now += frameMs;
        scene.update(now, frameMs);
        scene.isProcessing = false;
      }
      return (now - from) / 1000;
    }, 1000 / hz);
    // A moment of it went by for real before the clock was taken over.
    expect(seconds).toBeGreaterThan(50);
    expect(seconds).toBeLessThan(62);
  });
}

test('a game whose toys do not download says so and lets go', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*.glb', (route) => route.abort());
  await page.goto('./?signal=local&fake=2');
  await waitForLobby(page, 2);
  await page.evaluate(() => (window as TestWindow).phonemote?.game.scene.getScene('lobby').scene.start('tennis', { mode: 'versus' }));
  const note = page.locator('.arcade-error');
  await expect(note).toBeVisible();
  // Visible to the person, not only to the page: nothing lies on top of it. The
  // screens let the mouse through, and what does that is not found at a point.
  await page.addStyleTag({ content: '* { pointer-events: auto !important }' });
  expect(
    await note.evaluate((node) => {
      const { innerWidth, innerHeight } = window;
      return node.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2));
    }),
  ).toBe(true);
  await page.screenshot({ path: `${SCREENS}/failed-download.png` });
  await expect.poll(() => page.evaluate(() => (window as TestWindow).phonemote?.game.scene.isActive('lobby')), { timeout: 15_000 }).toBe(true);
  expect(errors).toEqual([]);
});

for (const game of GAMES) {
  for (const mode of game.modes) {
    test(`${game.key} / ${mode.key}: ${TOTAL_SECONDS}s of play without an error`, async ({
      page,
    }) => {
      // Two vCPUs on CI, software WebGL, thirty seconds of game per test.
      test.setTimeout(120_000);
      const problems = watchForProblems(page);
      await page.goto(`./?signal=local&fake=${mode.minPlayers}`);
      await waitForLobby(page, mode.minPlayers);

      // What the lobby's launch does, without needing the menu focus there.
      await page.evaluate(
        ({ key, modeKey, calibration, input }) => {
          const w = window as TestWindow;
          const handle = w.phonemote;
          if (!handle) throw new Error('the page handle is missing');
          handle.game.loop.sleep();
          handle.session.configureInput(input);
          handle.game.scene
            .getScene('lobby')
            .scene.start(calibration ? 'calibration' : key, { mode: modeKey, next: key });
          w.e2e = { now: performance.now(), frame: 0, reached: false, left: false };
        },
        { key: game.key, modeKey: mode.key, calibration: game.calibration, input: mode.input },
      );

      await waitUntilLoaded(page, game.key, mode.minPlayers);
      await play(page, EARLY_SECONDS, game.key, mode.minPlayers);
      await page.screenshot({ path: `${SCREENS}/${game.key}-${mode.key}-early.png` });
      const result = await play(page, TOTAL_SECONDS - EARLY_SECONDS, game.key, mode.minPlayers);
      await page.screenshot({ path: `${SCREENS}/${game.key}-${mode.key}-late.png` });

      expect(result.error).toBeNull();
      expect(result.reached, 'the game scene never became active').toBe(true);
      if (SELECTS.includes(game.key)) {
        expect(await screenOf(page, game.key), 'the players never got past the select screen').not.toBe('select');
      }
      expect(problems).toEqual([]);
    });
  }
}

for (const [key, mode] of [['party', 'versus'], ['statue-race', 'party'], ['freeze-frame', 'party']] as const) {
  test(`${key} with all ten seats taken: ${TOTAL_SECONDS}s without an error`, async ({ page }) => {
    test.setTimeout(180_000);
    const problems = watchForProblems(page);
    await page.goto('./?signal=local&fake=10');
    await waitForLobby(page, 10);
    await page.evaluate(
      ({ gameKey, modeKey }) => {
        const w = window as TestWindow;
        const handle = w.phonemote;
        if (!handle) throw new Error('the page handle is missing');
        handle.game.loop.sleep();
        handle.game.scene.getScene('lobby').scene.start(gameKey, { mode: modeKey, next: gameKey });
        w.e2e = { now: performance.now(), frame: 0, reached: false, left: false };
      },
      { gameKey: key, modeKey: mode },
    );
    await waitUntilLoaded(page, key, 10);
    if (SELECTS.includes(key)) {
      // The keyboard has keys for four; the other six are ready by hand.
      await page.evaluate((gameKey) => {
        const scene = (window as TestWindow).phonemote?.game.scene.getScene(gameKey) as unknown as { ready: Set<number> };
        for (let id = 1; id <= 10; id += 1) scene.ready.add(id);
      }, key);
    }
    await play(page, EARLY_SECONDS, key, 10);
    await page.screenshot({ path: `${SCREENS}/${key}-ten-early.png` });
    const result = await play(page, TOTAL_SECONDS - EARLY_SECONDS, key, 10);
    await page.screenshot({ path: `${SCREENS}/${key}-ten-late.png` });
    expect(result.error).toBeNull();
    expect(result.reached).toBe(true);
    if (SELECTS.includes(key)) expect(await screenOf(page, key)).not.toBe('select');
    expect(problems).toEqual([]);
  });
}
