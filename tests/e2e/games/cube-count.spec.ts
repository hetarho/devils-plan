import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// PLAY-1, PLAY-2, PLAY-6 (ARCH-4): Cube Count through input and outcome. The assembly count never reaches a
// client before the board closes, so a solve is made by a computer seat and the human side is driven through a
// wrong guess, the 20-second lock and the retry.

test('both players watch the rotating assembly; a wrong guess locks its author for 20 seconds', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '큐브 세기', { label: '큐브' });
  try {
    for (const { page } of [host, guest]) {
      await expect(page.locator('canvas[aria-label*="회전하는 3D 큐브"]')).toBeVisible();
      await expect(page.locator('#answer')).toBeVisible();
      await expect(page.getByLabel('참가자 진행 현황')).toContainText('푸는 중');
    }

    // A wrong guess: the smallest allowed count. Its author gets feedback and the form closes for the lock.
    const min = Number(await host.page.locator('#answer').getAttribute('min'));
    await host.page.locator('#answer').fill(String(min));
    await host.page.getByRole('button', { name: '개수 맞히기' }).click();
    await expect(host.page.locator('#answer-status')).toBeVisible();
    await expect(host.page.locator('#answer')).toBeHidden();
    // The other seat keeps its form and sees no solver.
    await expect(guest.page.locator('#answer')).toBeVisible();
    await expect(guest.page.getByLabel('참가자 진행 현황')).not.toContainText('번째 정답');

    // After the lock the same assembly takes another guess without leaving the screen.
    await expect(host.page.locator('#answer')).toBeVisible({ timeout: 30_000 });
    await expect(host.page.locator('canvas[aria-label*="회전하는 3D 큐브"]')).toBeVisible();
  } finally {
    await closePlayers([host, guest]);
  }
});

test('a computer seat solves first, the solve order is public and the shared countdown opens the answer', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { host, guest } = await startRoomGame(browser, '큐브 세기', { label: '큐브봇', bots: 1 });
  try {
    // Two humans and one computer: the board stays open while two seats are unsolved, and the computer's solve
    // shows to both as the first correct submission.
    for (const { page } of [host, guest]) {
      await expect(page.getByLabel('참가자 진행 현황')).toContainText('1번째 정답', {
        timeout: 120_000,
      });
    }

    // The guest leaves the unsolved roster; the host is then the only unsolved seat, so the board closes, the
    // answer shows with a shared countdown and the game moves on without a click (PLAY-6).
    await guest.page.locator('[data-leave]').click();
    await expect(host.page.locator('#round-countdown')).toBeVisible({ timeout: 30_000 });
    await expect(host.page.locator('.answer-total').first()).toContainText('전체 큐브');
    await expect(host.page.locator('#standings')).toBeVisible({ timeout: 60_000 });
  } finally {
    await closePlayers([host, guest]);
  }
});
