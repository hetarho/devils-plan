import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-1, GAMES-16 (ARCH-4): the Vault. The residents search the shared room: the dressing-table outlet is dead,
// its cover comes off to show a hole shaped like a key piece, a piece in the hole lights a question mark on the
// wall, and tearing that wallpaper opens the key stage with the wall's key hole and the piece tray.

test('the room is searched step by step until the key hole opens for both residents', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { host, guest } = await startRoomGame(browser, '생활동 비밀금고', { label: '금고' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByLabel('생활동', { exact: true })).toBeVisible();
      await expect(page.getByText('생활동 어딘가에 숨은 장치가 있어요.')).toBeVisible();
    }

    // Searching the plain spots only reads a note; the dressing table turns the outlet dead.
    await host.page.getByRole('button', { name: '침대', exact: true }).click();
    await expect(
      host.page.getByRole('button', { name: '먹통 콘센트 · 덮개 뜯어내기' }),
    ).toHaveCount(0);
    await host.page.getByRole('button', { name: '침대 옆 화장대' }).click();
    for (const page of pages) {
      await expect(page.getByRole('button', { name: '먹통 콘센트 · 덮개 뜯어내기' })).toBeVisible();
    }
    await expect(host.page.getByText('덮개가 살짝 들떠 있어요.')).toBeVisible();

    // Cover off, piece in the hole, wallpaper off: the key stage opens on both screens.
    await host.page.getByRole('button', { name: '먹통 콘센트 · 덮개 뜯어내기' }).click();
    await host.page.getByRole('button', { name: '피스 모양 구멍 · 피스 끼우기' }).click();
    for (const page of pages) {
      await expect(
        page.getByRole('button', { name: '물음표가 비친 벽 · 벽지 뜯어내기' }),
      ).toBeVisible();
    }
    await guest.page.getByRole('button', { name: '물음표가 비친 벽 · 벽지 뜯어내기' }).click();
    for (const page of pages) {
      await expect(page.getByLabel('벽 속 열쇠 구멍')).toBeVisible();
      await expect(page.getByRole('button', { name: /^피스 · 남은 \d+개$/ })).toBeVisible();
      await expect(page.getByRole('button', { name: '열쇠를 포기하고 돌아가기' })).toBeVisible();
    }

    // A piece can be turned in the tray before it is pressed into the hole.
    await host.page.getByRole('button', { name: '돌리기' }).click();
    await expect(host.page.getByRole('button', { name: /^피스 · 남은 \d+개$/ })).toBeVisible();
  } finally {
    await closePlayers([host, guest]);
  }
});
