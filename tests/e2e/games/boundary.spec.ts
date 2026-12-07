import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-14 (ARCH-4): Wall Go. Two players place pawns in the drawn order; only the seat on turn can act, and
// every placement shows on both boards.

const openCells = (page: Page) =>
  page.locator('[data-wall-cell]:not([disabled]):not(:has(.wall-pawn))');
const placedPawns = (page: Page) => page.locator('[data-wall-cell] .wall-pawn.square');

test('two players place pawns in turn and each pawn shows on both boards', async ({ browser }) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '벽바둑 2', { label: '벽바둑' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.locator('[aria-label="벽바둑 판"]')).toBeVisible();
      await expect(page.locator('[data-wall-cell]')).toHaveCount(49);
      await expect(page.locator('[data-wall-cell] .wall-pawn.circle')).toHaveCount(4);
      await expect(placedPawns(page)).toHaveCount(0);
    }

    // The seat order is drawn: exactly one board accepts a placement, the other has every square disabled.
    await expect
      .poll(
        async () => (await openCells(host.page).count()) + (await openCells(guest.page).count()),
      )
      .toBeGreaterThan(0);
    const first = (await openCells(host.page).count()) > 0 ? host : guest;
    const second = first === host ? guest : host;
    await expect(openCells(second.page)).toHaveCount(0);

    // The first seat adds a square pawn to the four starting circles.
    await openCells(first.page).first().click();
    for (const page of pages) await expect(placedPawns(page)).toHaveCount(1);

    // The turn passes: the other seat can now place and the first can not.
    await expect(openCells(second.page).first()).toBeVisible();
    await expect(openCells(first.page)).toHaveCount(0);
    await openCells(second.page).last().click();
    for (const page of pages) await expect(placedPawns(page)).toHaveCount(2);
  } finally {
    await closePlayers([host, guest]);
  }
});
