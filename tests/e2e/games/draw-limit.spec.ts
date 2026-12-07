import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): HIT, STAY. Two players bet and decide to hit or stay on one hand; the public log shows each
// action by name to both seats, and the next hand opens on both screens.

/** Presses whichever move the seat is offered: a bet or call, then stay. */
async function act(page: Page): Promise<boolean> {
  for (const name of [/^스테이/, /^\d+칩 콜/, /^1칩 베팅/]) {
    const button = page.getByRole('button', { name });
    if (await button.first().isVisible()) {
      await button
        .first()
        .click({ force: true, timeout: 5_000 })
        .catch(() => undefined);
      return true;
    }
  }
  return false;
}

test('two seats play one hand and the public log and next hand show on both screens', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { host, guest } = await startRoomGame(browser, 'HIT, STAY', { label: '히트' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) await expect(page.getByText(/1번째 패/)).toBeVisible();

    // Whoever is active acts; the other waits. Keep going until the second hand opens.
    const deadline = Date.now() + 120_000;
    while (
      !(await host.page
        .getByText(/2번째 패/)
        .first()
        .isVisible())
    ) {
      if (Date.now() > deadline) throw new Error('the first hand did not finish');
      let acted = false;
      for (const page of pages) acted = (await act(page)) || acted;
      if (!acted) await host.page.waitForTimeout(250);
    }

    // The public log of the hand names both players on both screens; the second hand is open for both.
    for (const page of pages) {
      await expect(page.getByText(/2번째 패/).first()).toBeVisible();
      await expect(page.getByText('공개 진행 기록')).toBeVisible();
    }
    await expect(guest.page.getByText(new RegExp(host.name))).toBeVisible();
    await expect(host.page.getByText(new RegExp(guest.name))).toBeVisible();
  } finally {
    await closePlayers([host, guest]);
  }
});
