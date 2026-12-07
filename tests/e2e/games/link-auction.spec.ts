import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-13 (ARCH-4): Point Gomoku. Two players share one 19 by 19 board; the selector marks three
// consecutive points, both bid privately, and the placed stone shows on both boards.

const board = (page: Page) => page.locator('[aria-label^="오목판"] button');

test('the selector marks three points, both seats bid and the stone shows on both boards', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '포인트 오목', { label: '오목' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) await expect(board(page)).toHaveCount(361);

    // The first selector is drawn: the seat that can press the marking button is the selector.
    const mark = (page: Page) => page.getByRole('button', { name: '이 세 지점으로 진행' });
    const selector = (await mark(host.page).count()) > 0 ? host : guest;
    await expect(mark(selector.page)).toBeVisible();
    const center = 9 * 19 + 8;
    await board(selector.page).nth(center).click();
    await board(selector.page)
      .nth(center + 2)
      .click();
    await expect(mark(selector.page)).toBeEnabled();
    await mark(selector.page).click();

    // Both seats bid at least one coin on every marked point, privately.
    for (const page of pages) {
      const more = page.getByRole('button', { name: /칩 더하기$/ });
      await expect(more).toHaveCount(3);
      for (let point = 0; point < 3; point += 1) await more.nth(point).click();
      await page.getByRole('button', { name: '이대로 칩 걸기' }).click();
    }

    // The bids settle together: one stone is placed and numbered on both boards, with no bid amounts shown.
    for (const page of pages) {
      await expect(page.locator('[aria-label^="오목판"] button[data-order]')).toHaveCount(1, {
        timeout: 30_000,
      });
      await expect(page.locator('[data-stake]')).toHaveCount(0);
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
