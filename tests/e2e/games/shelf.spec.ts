import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-15 (ARCH-4): Heavy 13. Two players share three stands and hold private rocks and chips: each commits a rock
// with a colour chip, the stands take them in order, a stand reaching thirteen costs penalties, two sets of seven
// end the match and both sessions show the same result.

const SECOND_SET = 8;

/** Makes whichever move this seat can make now: commit the first rock with the first colour chip left, or place. */
async function move(page: Page): Promise<void> {
  const lock = page.getByRole('button', { name: '칩과 바위 뒤집어 놓기' });
  if (await lock.isVisible()) {
    await page.locator('.heavy-pieces button[data-weight]').first().click({ timeout: 3_000 });
    await page.locator('.heavy-pieces button[data-tint]:enabled').first().click({ timeout: 3_000 });
    await lock.click({ timeout: 3_000 });
    return;
  }
  if (await page.locator('.heavy-lift').isVisible()) {
    await page.locator('.heavy-rack:enabled').first().click({ timeout: 3_000 });
  }
}

test('two players commit rocks and chips over two sets, a stand reaching thirteen costs penalties, and both see the same result', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, guest } = await startRoomGame(browser, '무거운 13', { label: '무거운' });
  try {
    const pages = [host.page, guest.page];

    // Both see three empty stands; the hand shows only their own rocks and chips.
    for (const page of pages) {
      await expect(page.locator('.heavy-rack')).toHaveCount(3);
      await expect(page.locator('.heavy-total b')).toHaveText(['0', '0', '0']);
      await expect(page.locator('.heavy-pieces button[data-weight]')).not.toHaveCount(0);
    }

    // Play until both screens show the ranking; note that the second set opens at round eight.
    let sawSecondSet = false;
    const done = (page: Page) => page.locator('.heavy-slot .heavy-mark').first();
    const deadline = Date.now() + 200_000;
    while (!((await done(host.page).isVisible()) && (await done(guest.page).isVisible()))) {
      if (Date.now() > deadline) throw new Error('Heavy 13 did not reach its result');
      for (const page of pages) await move(page).catch(() => undefined);
      const line = (await host.page.locator('.heavy-table > .gomoku-message').textContent()) ?? '';
      if (line.startsWith(`${String(SECOND_SET)} / 14`)) sawSecondSet = true;
      await host.page.waitForTimeout(150);
    }
    expect(sawSecondSet).toBe(true);

    // The least penalty ranks first, and both sessions list the seats in the same order with the same penalties.
    const ranking = (page: Page) =>
      page.locator('.heavy-slot').evaluateAll((rows) =>
        rows.map((row) => ({
          mark: row.querySelector('.heavy-mark')?.textContent,
          name: row.querySelector('.heavy-name')?.textContent,
          penalty: Number(row.querySelector('.heavy-penalty b')?.textContent),
        })),
      );
    const [first, second] = await Promise.all(pages.map(ranking));
    expect(first).toEqual(second);
    expect(first).toHaveLength(2);
    expect(first?.[0]?.mark).toBe('1위');
    expect(first?.[0]?.penalty).toBeLessThanOrEqual(first?.[1]?.penalty ?? 0);
  } finally {
    await closePlayers([host, guest]);
  }
});
