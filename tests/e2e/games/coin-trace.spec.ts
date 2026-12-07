import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Piggy Bank. The seat to act drops one coin in a bank in private and passes it. The whole table
// is then told how many black and white coins were added, and only that; the other seat saw nothing before.

test('a pass announces the added coin counts to both seats and nothing before it', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '돼지 저금통', { label: '저금' });
  try {
    const pages: Page[] = [host.page, guest.page];
    const drop = (page: Page) => page.getByRole('button', { name: '검정 하나 더' });
    await expect
      .poll(async () => (await drop(host.page).count()) + (await drop(guest.page).count()), {
        timeout: 30_000,
      })
      .toBe(1);
    const actor = (await drop(host.page).count()) ? host : guest;
    const other = actor === host ? guest : host;

    // The actor's own count shows on its screen only.
    await drop(actor.page).click();
    await expect(actor.page.locator('[aria-label="검정 1개"]')).toBeVisible();
    await expect(other.page.locator('[aria-label="검정 1개"]')).toHaveCount(0);
    for (const page of pages) await expect(page.getByText('검정 1 · 흰색 0')).toHaveCount(0);

    // Passing the bank to the other seat tells the whole table the added counts.
    await actor.page.getByRole('button', { name: `${other.name}에게 건네기` }).click();
    for (const page of pages) {
      await expect(page.getByText('검정 1 · 흰색 0').first()).toBeVisible({ timeout: 15_000 });
    }

    // The receiver is now the one answering: its screen offers the claim, the passer's does not.
    await expect(actor.page.getByRole('button', { name: '검정 하나 더' })).toHaveCount(0);
  } finally {
    await closePlayers([host, guest]);
  }
});
