import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-9 (ARCH-4): Russian Roulette. Two players share the ring of signal tiles with 16 private credits each: only
// the seat on turn can spend, a public check reaches both sessions, a private one stays with its owner, and the match
// ends when a seat runs out of credits and both sessions open the tiles.

const useTool = (page: Page) => page.getByRole('button', { name: '도구 사용' });
const credits = (page: Page) => page.locator('.roulette-credits b');
const chip = (page: Page) => page.locator('.roulette-chip-label');

/** The seat on turn presses a tool, names the first tile of the pair, and applies it. */
async function check(page: Page, tool: '공개 확인' | '비공개 확인'): Promise<void> {
  await page.getByRole('button', { name: new RegExp(`^${tool} `) }).click({ timeout: 3_000 });
  await page.locator('.roulette-token:enabled').first().click({ timeout: 3_000 });
  await useTool(page).click({ timeout: 3_000 });
}

test('only the seat on turn spends credits, a public check reaches both, a private one stays with its owner', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, guest } = await startRoomGame(browser, '러시안 룰렛', { label: '룰렛' });
  try {
    const pages = [host.page, guest.page];

    // Each seat starts with 16 private credits and sees the ring of tiles.
    for (const page of pages) {
      await expect(page.locator('.roulette-token')).not.toHaveCount(0);
      await expect(credits(page)).toHaveText('16');
      await expect(page.locator('#round-label')).toHaveText('1라운드 · 1번째 턴');
    }

    // Only the seat on turn has the apply button; the other seat's tools are out of reach.
    const onTurn = async (): Promise<Page> => {
      for (;;) {
        for (const page of pages) if (await useTool(page).isVisible()) return page;
        await host.page.waitForTimeout(100);
      }
    };
    const first = await onTurn();
    const other = pages.find((page) => page !== first);
    if (!other) throw new Error('two seats');
    await expect(useTool(other)).toHaveCount(0);
    await expect(other.locator('.roulette-tool-tray')).toHaveAttribute('inert', '');
    await expect(other.locator('.roulette-waiting')).toContainText('차례');

    // A public check: both sessions show the action at its seat and the actor's credits drop by one.
    await check(first, '공개 확인');
    await expect(chip(first).filter({ hasText: '공개 확인' })).toHaveCount(1);
    await expect(chip(other).filter({ hasText: '공개 확인' })).toHaveCount(1);
    await expect(credits(first)).toHaveText('15');
    await expect(credits(other)).toHaveText('16');

    // The turn passes; the other seat checks privately: its owner sees the check, the first seat only a private action.
    await expect(useTool(other)).toBeVisible();
    await check(other, '비공개 확인');
    await expect(chip(other).filter({ hasText: '비공개 확인' })).toHaveCount(1);
    await expect(chip(first).filter({ hasText: '비공개 행동' })).toHaveCount(1);
    await expect(chip(first).filter({ hasText: '비공개 확인' })).toHaveCount(0);
    await expect(credits(other)).toHaveText('14');

    // Play public checks until a seat runs out of credits; both hubs then show the result.
    const deadline = Date.now() + 200_000;
    const result = (page: Page) => page.locator('.roulette-hub.is-result');
    while (!((await result(host.page).isVisible()) && (await result(guest.page).isVisible()))) {
      if (Date.now() > deadline) throw new Error('Russian Roulette did not reach its result');
      for (const page of pages) {
        if (await useTool(page).isVisible()) await check(page, '공개 확인').catch(() => undefined);
      }
      await host.page.waitForTimeout(100);
    }
    for (const page of pages) {
      await expect(page.locator('.roulette-hub-result')).toHaveText(/통과|벌점/);
      await expect(page.locator('.roulette-stamp')).not.toHaveCount(0);
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
