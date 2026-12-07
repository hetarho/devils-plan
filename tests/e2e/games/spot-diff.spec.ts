import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-10, GAMES-16 (ARCH-4): Spot the Difference. Both seats memorise the same table, wait for the cover, then mark
// changed places privately. A seat's markers show only on its own screen, and exactly five changed places are told.

const cells = (page: Page) => page.getByRole('button', { name: /^\d행 \d열 · / });

test('memorise, wait for the cover, mark five places privately and lock them', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { host, guest } = await startRoomGame(browser, '달라진 그림 찾기', { label: '달라' });
  try {
    const pages: Page[] = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByText('원래 배치를 기억하세요')).toBeVisible();
      await expect(page.getByLabel(/원래 배치$/)).toBeVisible();
    }

    // Wait for each seat's ready action to reach the server before checking the shared scene.
    for (const page of pages) {
      const ready = page.getByRole('button', { name: '다 외웠어요' });
      await ready.press('Enter');
      await expect(ready).toHaveCount(0);
    }
    for (const page of pages) {
      await expect(page.getByText('바뀐 곳에 표식 놓기')).toBeVisible({ timeout: 45_000 });
      await expect(page.getByLabel(/바뀐 배치$/)).toBeVisible();
      await expect(page.getByText('바뀐 곳은 모두 5곳이에요.')).toBeVisible();
    }

    // The host marks one place; the mark shows on the host's own table only.
    await cells(host.page).first().click();
    await expect(host.page.getByRole('button', { name: /· 표식$/ })).toHaveCount(1);
    await expect(host.page.getByText('표식 1/5')).toBeVisible();
    await expect(guest.page.getByRole('button', { name: /· 표식$/ })).toHaveCount(0);

    // Pressing the same place again takes the mark back.
    await cells(host.page).first().click();
    await expect(host.page.getByRole('button', { name: /· 표식$/ })).toHaveCount(0);

    // Locking ends the marking for that seat; the other seat is still marking.
    await cells(host.page).first().click();
    await host.page.getByRole('button', { name: '표식 고정' }).press('Enter');
    await expect(host.page.getByText('표식을 남겼어요')).toBeVisible();
    await expect(guest.page.getByRole('button', { name: '표식 고정' })).toBeVisible();
  } finally {
    await closePlayers([host, guest]);
  }
});
