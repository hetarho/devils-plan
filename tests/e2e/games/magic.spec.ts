import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): God's Test. One challenger sets numbered tiles on the 7×7 test board; the other seat sees only
// whether the attempt is under way. A tile is moved by pressing it and then a place, and taken back through the
// tile box. The solution never reaches a client.

const tray = (page: import('@playwright/test').Page) =>
  page.locator('button.match-control', { hasText: /^\d+$/ });

test('the challenger places and takes back a tile; the other seat sees only the status', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { host, guest } = await startRoomGame(browser, '신의 시험', { label: '시험' });
  try {
    await expect(host.page.getByLabel('7×7 시험판')).toBeVisible();
    await expect(host.page.getByText('숫자 타일 1~49를 한 번씩 놓아')).toBeVisible();

    // The guest is told the challenger sits alone and gets neither board nor tiles.
    await expect(guest.page.getByText('도전자는 혼자 시험을 치러요.')).toBeVisible();
    await expect(guest.page.getByLabel('도전 현황')).toContainText('시험 중');
    await expect(guest.page.getByLabel('7×7 시험판')).toHaveCount(0);
    await expect(tray(guest.page)).toHaveCount(0);

    // Press a tile, then an empty place: the tile leaves the tray.
    const before = await tray(host.page).count();
    expect(before).toBeGreaterThan(0);
    const tile = (await tray(host.page).first().innerText()).trim();
    await tray(host.page).first().click();
    await host.page
      .getByRole('button', { name: /^자리 \d+$/ })
      .first()
      .click();
    await expect(tray(host.page)).toHaveCount(before - 1);

    // Press the placed tile, then the tile box: it comes back to the tray.
    await host.page.getByRole('button', { name: tile, exact: true }).first().click();
    await host.page.getByRole('button', { name: /^타일 보관함/ }).click();
    await expect(tray(host.page)).toHaveCount(before);
    await expect(guest.page.getByLabel('도전 현황')).toContainText('시험 중');
  } finally {
    await closePlayers([host, guest]);
  }
});
