import { expect, test, type Page } from '@playwright/test';
import { GAMES } from '../src/games.ts';

/**
 * The lobby as people meet it: ten seats, a menu for the mouse and the phone,
 * and no dependence on the 3D behind it.
 */

function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
  });
  return problems;
}

const active = (page: Page, key: string): Promise<boolean> =>
  page.evaluate(
    (wanted) =>
      (
        window as Window & { phonemote?: { game: { scene: { isActive(key: string): boolean } } } }
      ).phonemote?.game.scene.isActive(wanted) ?? false,
    key,
  );

test('ten players sit in the lobby, and a game for four says why it will not start', async ({ page }) => {
  const problems = watchForProblems(page);
  await page.goto('./?signal=local&fake=10');
  await expect(page.locator('.lb-name')).toHaveCount(10);
  await expect(page.locator('.lb-tile')).toHaveCount(GAMES.length);

  const brawl = page.locator('.lb-tile').nth(GAMES.findIndex((game) => game.key === 'brawl'));
  await brawl.click();
  await expect(page.locator('.lb-detail')).toContainText('최대 4명. 지금 10명');
  await page.locator('.lb-start').click();
  await page.waitForTimeout(300);
  expect(await active(page, 'lobby')).toBe(true);
  await page.screenshot({ path: 'dist/e2e-screens/lobby-ten.png' });
  expect(problems).toEqual([]);
});

test('the mouse picks a game and a mode and starts it', async ({ page }) => {
  const problems = watchForProblems(page);
  await page.goto('./?signal=local&fake=1');
  await expect(page.locator('.lb-name')).toHaveCount(1);
  await page.locator('.lb-tile').nth(GAMES.findIndex((game) => game.key === 'kart')).click();
  await page.locator('.lb-mode').last().click();
  await expect(page.locator('.lb-mode').last()).toHaveAttribute('data-on', '');
  await page.locator('.lb-start').click();
  await expect.poll(() => active(page, 'kart')).toBe(true);
  await expect(page.locator('.lb')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the menu works in a browser that cannot draw the desk', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      return args[0] === 'webgl2' ? null : real.apply(this, args);
    } as HTMLCanvasElement['getContext'];
  });
  await page.goto('./?signal=local&fake=2');
  await expect(page.locator('.lb-name')).toHaveCount(2);
  await expect(page.locator('.lb-qr img')).toBeVisible();
  await page.locator('.lb-tile').nth(1).click();
  await expect(page.locator('.lb-title')).toHaveText(GAMES[1]!.name);
  expect(errors).toEqual([]);
});
