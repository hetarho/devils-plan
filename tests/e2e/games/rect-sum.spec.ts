import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-1, GAMES-7 (ARCH-4): Count the Rectangles. Both seats read the same grid; one claims the buzzer and makes a
// public call. A wrong call locks that seat's team out of this grid while the other seat can still buzz. The count
// of rectangles stays on the server.

test('one seat claims the buzzer, a wrong call is public and locks that seat out of the grid', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '네모 세기', { label: '네모' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByLabel(/^합이 \d+인 직사각형/)).toBeVisible();
      await expect(page.getByRole('button', { name: '버저 누르기' })).toBeVisible();
    }

    // The host claims the buzzer: both see whose call it is, only the host gets the number entry.
    await host.page.getByRole('button', { name: '버저 누르기' }).click();
    for (const page of pages) {
      await expect(page.getByText(`${host.name} 버저 · 10초 안에 답하기`)).toBeVisible();
    }
    await expect(host.page.getByLabel('네모 개수')).toBeVisible();
    await expect(guest.page.getByLabel('네모 개수')).toHaveCount(0);

    // The largest allowed count cannot be right: the miss is announced and locks the host's team out.
    await host.page.getByLabel('네모 개수').fill('2500');
    await host.page.getByRole('button', { name: '말하기' }).click();
    for (const page of pages) {
      await expect(page.getByText(`${host.name} · 2500 · 오답`)).toBeVisible({ timeout: 15_000 });
    }
    await expect(
      host.page.getByText('오답을 말해서 이 문제에서는 우리 팀이 다시 답할 수 없어요.'),
    ).toBeVisible();
    await expect(host.page.getByRole('button', { name: '버저 누르기' })).toHaveCount(0);

    // The other seat can still buzz on the same grid.
    await expect(guest.page.getByRole('button', { name: '버저 누르기' })).toBeVisible();
  } finally {
    await closePlayers([host, guest]);
  }
});
