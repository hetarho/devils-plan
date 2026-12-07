import { expect, test } from '@playwright/test';
import {
  addBot,
  closePlayers,
  enter,
  joinRoom,
  openCasualRoom,
  openPlayers,
  playSpotToResults,
  roomTitle,
  startGame,
} from './players.ts';

// PLAY-3: two players enter, one opens a casual room and the other joins it from the room list; the
// host adds a computer seat and opens the game picker.

test('two players share a lobby, the host adds a bot and opens the picker', async ({ browser }) => {
  const [host, guest] = await openPlayers(browser, ['호스트', '손님']);
  if (!host || !guest) throw new Error('two players');
  const title = roomTitle('흐름');
  try {
    await enter(host.page, host.name);
    await enter(guest.page, guest.name);
    await openCasualRoom(host.page, title);

    await expect(guest.page.getByRole('button', { name: `${title} 입장` })).toBeVisible();
    await joinRoom(guest.page, title);
    for (const { page } of [host, guest]) {
      await expect(page.locator('#lobby-players')).toContainText(host.name);
      await expect(page.locator('#lobby-players')).toContainText(guest.name);
    }

    await addBot(host.page);
    await expect(guest.page.locator('#players-heading')).toContainText('3');

    await host.page.locator('#start-game').click();
    await expect(host.page.locator('#picker-heading')).toBeVisible();
    await expect(host.page.locator('#picker-count')).toContainText('3명');
  } finally {
    await closePlayers([host, guest]);
  }
});

// PLAY-3: the host starts a picked game for the same members, it plays to its result on both pages, and the
// host's 대기실로 돌아가기 brings both players back to the same lobby with the bot seat kept.
// Held until the room wraps the engine view with its turn key and round as the legacy server did
// (server.mjs runningMatch); apps/server/src/match/runtime.ts sends the bare view, the client's
// contract check drops it, and the page stays on the picker.
test.fixme('the picked game plays to its results and both return to the lobby', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const [host, guest] = await openPlayers(browser, ['결과방장', '결과손님']);
  if (!host || !guest) throw new Error('two players');
  const title = roomTitle('결과');
  try {
    await enter(host.page, host.name);
    await enter(guest.page, guest.name);
    await openCasualRoom(host.page, title);
    await joinRoom(guest.page, title);
    await addBot(host.page);
    await startGame(host.page, '달라진 그림 찾기');

    await Promise.all([playSpotToResults(host.page), playSpotToResults(guest.page)]);
    for (const { page } of [host, guest]) {
      await expect(page.locator('#standings')).toContainText(host.name);
      await expect(page.locator('#standings')).toContainText(guest.name);
    }
    await expect(guest.page.locator('#answer-status')).toContainText('대기실로 돌아갈 때까지');

    await host.page.getByRole('button', { name: '대기실로 돌아가기' }).click();
    for (const { page } of [host, guest]) {
      await expect(page.locator('#lobby-heading')).toHaveText(title);
      await expect(page.locator('#lobby-players')).toContainText(host.name);
      await expect(page.locator('#lobby-players')).toContainText(guest.name);
      await expect(page.locator('#players-heading')).toContainText('3');
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
