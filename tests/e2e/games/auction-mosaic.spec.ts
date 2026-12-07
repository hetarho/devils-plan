import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Auction Bingo. Two players name a box with their tag, bid physical coins into the sealed
// tray and the lot is awarded at the end of the round, with the same shared bingo board on both screens.

test('both seats tag a box, seal a coin bid and the round ends for both', async ({ browser }) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '경매 빙고', { label: '빙고' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByText('빙고판 · 모두 같은 판이에요')).toBeVisible();
      await expect(page.getByLabel('1 / 7 라운드')).toBeVisible();
    }

    // Each seat puts its name tag into a box.
    for (const page of pages) {
      await page
        .getByRole('button', { name: /상자에 이름표 넣기$/ })
        .first()
        .click();
    }

    // Each seat loads one coin into its tray and seals the bid; the other seat sees nothing of the amount.
    for (const page of pages) {
      await page
        .getByRole('button', { name: /원 동전을 입찰함에 넣기$/ })
        .first()
        .click();
      await expect(page.getByRole('button', { name: /원 동전을 주머니로 되돌리기$/ })).toHaveCount(
        1,
      );
      await page.getByRole('button', { name: /원으로 봉인$/ }).click();
      if (page === host.page) {
        await expect(
          page.getByText(/원으로 봉인했어요\. 다른 참가자를 기다리는 중이에요\./),
        ).toBeVisible();
      }
    }

    // Both bids are in: the sealed trays close and the table shows the last round's price tag.
    for (const page of pages) {
      await expect(page.getByLabel('2 / 7 라운드')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('.auc-last')).toHaveCount(3);
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
