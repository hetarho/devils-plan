import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Equation Tower. Both seats read the same shared tower. A seat claims the buzzer and declares
// the number of moves it needs; the other seat may undercut or let it stand, and the declarer then builds the tower
// with exactly that many moves while the other seat only watches.

test('a seat declares its move count publicly, the other lets it stand and the declarer builds alone', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '수식의 탑', { label: '수탑' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByLabel('공유 수식 작업대')).toBeVisible();
      await expect(page.getByRole('button', { name: /^선언 버저/ })).toBeVisible();
      await expect(page.getByText('필요한 이동 횟수를 5분 안에 버저로 선언하세요.')).toBeVisible();
    }

    // The host claims the buzzer and is the only one asked for a move count.
    await host.page.getByRole('button', { name: /^선언 버저/ }).click();
    await expect(host.page.getByLabel('필요한 이동 횟수')).toBeVisible();
    await expect(guest.page.getByLabel('필요한 이동 횟수')).toHaveCount(0);

    await host.page.getByLabel('필요한 이동 횟수').fill('14');
    await host.page.getByRole('button', { name: '이동 횟수 선언' }).click();
    for (const page of pages) {
      await expect(page.getByLabel('참가자 점수')).toContainText('14회 선언', { timeout: 15_000 });
    }

    // The guest is offered a smaller count; letting the declaration stand opens the build for the host alone.
    await guest.page.getByRole('button', { name: '더 줄이지 않기' }).click();
    await expect(host.page.getByRole('button', { name: '이번 시도 포기' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(host.page.getByText('0 / 14회 이동')).toBeVisible();
    await expect(guest.page.getByRole('button', { name: '이번 시도 포기' })).toHaveCount(0);
    await expect(guest.page.getByLabel('참가자 점수')).toContainText('0/14회 이동');
  } finally {
    await closePlayers([host, guest]);
  }
});
