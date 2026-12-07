import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Gradation. Each seat arranges seven number cubes behind its own screen. In play the other seat
// sees only the colour of the cup on the stand, never its number; the round counter moves on once both have played.

/** The seven cubes each seat hides: a legal set (two of a value at most, total under 30). */
const CUBES = [0, 0, 1, 1, 2, 2, 3];

async function arrange(page: Page) {
  for (const value of CUBES) {
    await page.getByRole('button', { name: new RegExp(`^${String(value)} · 남은`) }).click();
    await page
      .getByRole('button', { name: /^빈 컵 · / })
      .first()
      .click();
  }
  await page.getByRole('button', { name: '가림막 닫기' }).click();
}

test('seats hide their cubes, the other sees only a colour on the stand and both finish a round', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { host, guest } = await startRoomGame(browser, '그라데이션', { label: '그라' });
  try {
    const pages: Page[] = [host.page, guest.page];
    for (const page of pages)
      await expect(page.getByText('숫자 큐브를 컵에 숨겨 배열하기')).toBeVisible();

    // Each screen holds its own tray only; the other seat is told just whether the arrangement is done.
    await arrange(host.page);
    await expect(host.page.getByText(/^내 가림막/)).toBeVisible();
    await expect(guest.page.getByText('배열 중').first()).toBeVisible();
    await arrange(guest.page);

    // The leader plays a cup first: the other seat sees the cup's colour on the stand, never a number.
    for (const page of pages)
      await expect(page.getByText(/의 컵$/)).toBeVisible({ timeout: 30_000 });
    const cups = (page: Page) => page.getByRole('button', { name: /^\d · / });
    const leader = (await cups(host.page).count()) > 0 ? host : guest;
    const follower = leader === host ? guest : host;
    const playCup = async (page: Page) => {
      await cups(page).first().click();
      await page.getByRole('button', { name: '컵 놓는 곳' }).click();
    };
    await playCup(leader.page);
    const stand = follower.page.getByLabel('공개 대결 받침', { exact: true });
    await expect(stand).toContainText(leader.name);
    await expect(stand).toContainText('먹빛');
    await expect(stand).not.toContainText(/\d/);

    // The follower answers with its own cup and the first of seven rounds is closed on both screens.
    await playCup(follower.page);
    for (const page of pages) {
      await expect(page.getByText(/2\/7 라운드/).first()).toBeVisible({ timeout: 45_000 });
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
