import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-10, GAMES-16 (ARCH-4): Loop Fence. Each seat draws its own fence on a board with clue counts; a line goes on
// by pressing between two dots, a blank side is marked with a cross, and an answer that is not one closed loop
// passes nobody. The other seat sees only the finish order.

test('draw a line, cross a side, and an unfinished answer is refused', async ({ browser }) => {
  test.setTimeout(90_000);
  const { host, guest } = await startRoomGame(browser, '울타리 치기', { label: '울타' });
  try {
    const board = host.page.getByLabel('내 울타리 판');
    await expect(board).toBeVisible();
    await expect(host.page.getByText('점을 이웃 점으로 끌거나')).toBeVisible();

    // A line between two dots: the open side turns into a drawn one, and pressing again takes it off.
    const open = board.locator('.match-tone-fence-h-open').first();
    await open.click();
    await expect(board.locator('.match-tone-fence-h-on')).toHaveCount(1);
    await board.locator('.match-tone-fence-h-on').first().click();
    await expect(board.locator('.match-tone-fence-h-on')).toHaveCount(0);

    // The cross tool marks a side as empty.
    await host.page.getByRole('button', { name: '빈 변 표시' }).click();
    await board.locator('.match-tone-fence-v-open').first().click();
    await expect(board.getByRole('button', { name: '×' })).toHaveCount(1);

    // Submitting an unfinished fence passes nobody and the seat keeps playing.
    await host.page.getByRole('button', { name: '답안 제출' }).click();
    await expect(host.page.getByText('아직 정답이 아니에요.')).toBeVisible();
    await expect(host.page.getByRole('button', { name: '답안 제출' })).toBeVisible();

    // The other seat shows nobody finished and none of the host's lines.
    await expect(guest.page.getByLabel('완성 순서')).not.toContainText('번째 완성');
    await expect(
      guest.page.getByLabel('내 울타리 판').getByRole('button', { name: '×' }),
    ).toHaveCount(0);
  } finally {
    await closePlayers([host, guest]);
  }
});
