import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-8 (ARCH-4): Flags Around the World. Two sessions watch the flash sequence, see the blank interval,
// answer from the image-only grid and let the room clock close the round.

test('flags flash in both sessions, a blank follows, picks score and the clock closes the round', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { host, guest } = await startRoomGame(browser, '만국기', { label: '만국기' });
  try {
    for (const { page } of [host, guest]) {
      await expect(page.locator('.flag-grid img, .puzzle-tile img').first()).toBeVisible({
        timeout: 30_000,
      });
    }

    // The flash ends in a blank interval: no flag image on either screen while the grid is not yet shown.
    for (const { page } of [host, guest]) {
      await expect(page.locator('.puzzle-tile img')).toHaveCount(0, { timeout: 90_000 });
    }

    // The answer grid holds only images: pressable tiles with no country name in their text. The room's
    // default step 3 offers 16 choices (the `choices` level row).
    const choices = host.page.locator('button[data-pick]');
    await expect(choices.first()).toBeVisible({ timeout: 60_000 });
    expect(await choices.count()).toBe(16);
    await expect(choices.first()).toHaveText('');

    // The host picks a mixture of images and confirms; the guest stays silent until the clock closes.
    for (const index of [0, 1, 2]) await choices.nth(index).click();
    await expect(host.page.getByText('3개 선택')).toBeVisible();
    await host.page.getByRole('button', { name: '고른 국기 확정' }).click();
    await expect(host.page.locator('#answer-status')).toContainText('답안 제출 완료');

    // The answer window ends on the room clock and both sessions reach the round's score.
    for (const { page } of [host, guest]) {
      await expect(page.locator('.reveal-box')).toContainText('이번 라운드', { timeout: 120_000 });
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
