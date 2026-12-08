import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Secret Code. Both seats read the same clues and open cards. One buzzes and answers with a
// wrong code: the miss is public, the seat is locked out of this problem, the other seat can still buzz, and the
// dealt solution stays on the server.

test('a buzz and a wrong code are public, lock the seat out and never show the solution', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '비밀 코드', { label: '코드' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByText('1라운드 · 조건에 맞는 카드 네 장을 찾으면 버저')).toBeVisible();
      await expect(page.getByText('단서 카드')).toBeVisible();
      await expect(page.getByText('공개 카드')).toBeVisible();
    }

    // The host buzzes: both screens show whose answer it is, but only the host gets the code entry.
    await host.page.getByRole('button', { name: '버저 누르기' }).click();
    for (const page of pages) {
      await expect(page.getByText(`${host.name}의 대답 시간 · 10초`)).toBeVisible();
    }
    await expect(host.page.getByLabel('코드 네 글자 · 순서 상관없음')).toBeVisible();
    await expect(guest.page.getByLabel('코드 네 글자 · 순서 상관없음')).toHaveCount(0);

    // A code on four identical cards cannot be the solution: it is announced as a miss and the seat is locked out.
    await host.page.getByLabel('코드 네 글자 · 순서 상관없음').fill('AAAA');
    await host.page.getByRole('button', { name: '코드 말하기' }).click();
    for (const page of pages) {
      await expect(page.getByText(`${host.name} 실패`)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('풀지 못한 문제의 코드')).toHaveCount(0);
    }
    await expect(host.page.getByRole('button', { name: '버저 누르기' })).toHaveCount(0);
    await expect(host.page.getByText('오답 · 이 문제 잠금')).toBeVisible();

    // The other seat can still buzz on the same problem.
    await expect(guest.page.getByRole('button', { name: '버저 누르기' })).toBeVisible();
  } finally {
    await closePlayers([host, guest]);
  }
});
