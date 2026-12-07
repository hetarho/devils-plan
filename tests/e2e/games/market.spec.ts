import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Mystery Market. Two players trade in one live market round. A buy order lands in the
// player's own record, the other seat's account stays private, and the round moves on once both finish trading.

test('each seat buys a stock, finishes trading and the round moves on for both', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '미스터리 거래소', { label: '거래' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByText('미스터리 거래소 · 1/24라운드')).toBeVisible();
      await expect(page.getByText(/^현금 /)).toBeVisible();
    }

    // The first stock is selected; open its buy entry, order one share and see it in my own record.
    for (const page of pages) {
      await page.getByRole('button', { name: /^매수 주문/ }).click();
      await page.getByRole('spinbutton').fill('1');
      await page.getByRole('button', { name: '매수 주문 실행' }).click();
      await expect(page.getByLabel('내 주문 기록')).toContainText(/매수 .+ 1주 · /);
    }

    // Trading ends when both seats finish; the next round opens on both screens.
    await host.page.getByRole('button', { name: /^이번 라운드 거래 마치기/ }).click();
    await expect(host.page.getByRole('button', { name: /^이번 라운드 거래 마치기/ })).toHaveCount(
      0,
    );
    await expect(guest.page.getByText('미스터리 거래소 · 1/24라운드')).toBeVisible();
    await guest.page.getByRole('button', { name: /^이번 라운드 거래 마치기/ }).click();
    for (const page of pages) {
      await expect(page.getByText('미스터리 거래소 · 2/24라운드')).toBeVisible({ timeout: 30_000 });
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
