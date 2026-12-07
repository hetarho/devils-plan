import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-7 (ARCH-4): Either Or. Two players vote privately on the first choices and both sessions move on to the
// next choice together. The Garden stage (GAMES-12) sits behind the cube and rectangle stages, whose answers stay
// on the server, so its scenario is held with its steps below.

test('both seats cast the first two private votes and the table moves on together', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '양자택일', { label: '양택' });
  try {
    const pages = [host.page, guest.page];

    // Choice 1: reserve bonus or insurance. Each seat picks on its own terminal; the pick is acknowledged privately.
    for (const page of pages)
      await expect(page.getByText('선택 1 · 성과금 또는 보험금')).toBeVisible();
    await host.page.getByRole('button', { name: /^성과금/ }).click();
    await expect(host.page.getByText(/'성과금' 선택 완료/)).toBeVisible();
    await expect(guest.page.getByText(/'성과금' 선택 완료/)).toHaveCount(0);
    await guest.page.getByRole('button', { name: /^보험금/ }).click();

    // Once everyone has chosen, both sessions open choice 2 (team or solo).
    for (const page of pages) {
      await expect(page.getByText('선택 2 · 팀 또는 개인')).toBeVisible({ timeout: 30_000 });
    }
    for (const page of pages) await page.getByRole('button', { name: /^개인/ }).click();

    // Choice 2 settles for both seats: the next stage replaces the team-or-solo vote on both screens.
    for (const page of pages) {
      await expect(page.getByText('선택 2 · 팀 또는 개인')).toHaveCount(0, { timeout: 30_000 });
    }
  } finally {
    await closePlayers([host, guest]);
  }
});

test.fixme('choices one to five lead to the Garden table with the carried scores and priority, then choice nine and the outcome', async ({
  browser,
}) => {
  // 1. Two players start 양자택일 and vote on choices 1 to 5; the cube and rectangle stages in between close.
  // 2. Garden opens as the shared table after choice five with each seat's carried score and cube priority (GAMES-12).
  // 3. The draft runs in ascending incoming score then priority; each seat's installation shows on the other session
  //    and an occupied square is refused; tile placement works by pointer and by keyboard.
  // 4. Garden results are shown, each participant's settled points are added once, and play continues at choice 9.
  // 5. The final stage ends with the match outcome on both sessions.
  // Held: the cube and rectangle answers stay on the server, so no browser seat can pass those stages by hand
  // (see cube-count.spec.ts); this needs a seeded room or a test hook to reach Garden.
  void browser;
});
