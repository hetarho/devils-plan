import { expect, test } from '@playwright/test';
import {
  closePlayers,
  enter,
  openCasualRoom,
  openPlayers,
  roomTitle,
  startGame,
} from '../players.ts';

// GAMES-16 (ARCH-4): God's Test. One challenger sets numbered tiles on the 5×5 test board; the other seat sees only
// whether the attempt is under way. A tile is moved by pressing it and then a place, and taken back through the
// tile box. The solution never reaches a client.

const tray = (page: import('@playwright/test').Page) =>
  page.locator('button.match-control', { hasText: /^\d+$/ });

test('the solo challenger places and takes back a tile without exposing the board to a visitor', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const [host, guest] = await openPlayers(browser, ['시험도전자', '시험방문자']);
  if (!host || !guest) throw new Error('two browser contexts');
  try {
    await enter(host.page, host.name);
    await enter(guest.page, guest.name);
    await openCasualRoom(host.page, roomTitle('시험'));
    await startGame(host.page, '신의 시험');
    await expect(host.page.getByLabel('5×5 시험판')).toBeVisible();
    await expect(host.page.getByText('숫자 타일 1~25를 한 번씩 놓아')).toBeVisible();

    // A visitor remains on the room list and gets neither board nor tiles.
    await expect(guest.page.locator('#rooms-heading')).toBeVisible();
    await expect(guest.page.getByLabel('5×5 시험판')).toHaveCount(0);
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
    await expect(guest.page.getByLabel('5×5 시험판')).toHaveCount(0);
  } finally {
    await closePlayers([host, guest]);
  }
});
