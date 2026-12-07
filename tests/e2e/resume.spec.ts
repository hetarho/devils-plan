import { expect, test } from '@playwright/test';
import { closePlayers, enter, openCasualRoom, openPlayers, roomTitle } from './players.ts';

// PLAY-13: a page closed and opened again on the same device returns to its seat; a second page of
// the same device while the first still holds the seat enters as a new player.

test('a reopened page resumes the seat and a second open page enters anew', async ({ browser }) => {
  const [player] = await openPlayers(browser, ['다시온']);
  if (!player) throw new Error('one player');
  const title = roomTitle('복귀');
  try {
    await enter(player.page, player.name);
    await openCasualRoom(player.page, title);

    await player.page.close();
    const reopened = await player.context.newPage();
    await reopened.goto('/');
    await expect(reopened.locator('#lobby-heading')).toHaveText(title);
    await expect(reopened.locator('#lobby-players')).toContainText(player.name);

    const second = await player.context.newPage();
    await second.goto('/');
    await expect(second.locator('#player-name')).toBeVisible();
    await expect(second.locator('#lobby-heading')).toHaveCount(0);
    await expect(reopened.locator('#lobby-heading')).toHaveText(title);
  } finally {
    await closePlayers([player]);
  }
});
