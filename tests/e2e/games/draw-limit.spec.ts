import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): HIT, STAY. Two players bet and decide to hit or stay on one hand; the public log shows each
// action by name to both seats, and the next hand opens on both screens.

/** Presses whichever turn action the seat is offered. */
async function act(page: Page): Promise<boolean> {
  for (const name of [/^스테이/, /^\d+칩 콜/, /^1칩 베팅/]) {
    const button = page.getByRole('button', { name });
    if ((await button.isVisible()) && (await button.isEnabled())) {
      await button.click();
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
    for (const page of pages) {
      await expect(page.getByRole('heading', { name: /^HIT, STAY · 1번째 패/ })).toBeVisible();
      await page
        .getByRole('button', { name: / · 비공개$/ })
        .first()
        .click();
      await page.getByRole('button', { name: /^카드 한 장 공개 · / }).click();
    }

    // Whoever is active acts; the other waits until the first hand settles.
    const deadline = Date.now() + 90_000;
    while (
      !(await host.page
        .getByRole('heading', { name: 'HIT, STAY · 1번째 패 · 팟 정산' })
        .isVisible())
    ) {
      if (Date.now() > deadline) throw new Error('the first hand did not finish');
      let acted = false;
      for (const page of pages) acted = (await act(page)) || acted;
      if (!acted) await host.page.waitForTimeout(250);
    }

    // Both seats see each player's public actions before the next hand clears the log.
    await Promise.all(
      pages.map(async (page) => {
        const log = page.getByLabel('공개 진행 기록');
        await expect(log).toContainText(`${host.name} · 스테이`);
        await expect(log).toContainText(`${guest.name} · 스테이`);
        await expect(page.getByRole('heading', { name: /^HIT, STAY · 2번째 패/ })).toBeVisible();
      }),
    );
  } finally {
    await closePlayers([host, guest]);
  }
});
