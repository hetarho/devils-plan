import { expect, test } from '@playwright/test';
import {
  closePlayers,
  enter,
  joinRoom,
  openCasualRoom,
  openPlayers,
  roomTitle,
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

    await host.page
      .getByRole('button', { name: /번 자리 봇 추가$/ })
      .first()
      .click();
    await expect(host.page.getByRole('button', { name: /번 자리 봇 빼기$/ })).toHaveCount(1);
    await expect(guest.page.locator('#players-heading')).toContainText('3');

    await host.page.locator('#start-game').click();
    await expect(host.page.locator('#picker-heading')).toBeVisible();
    await expect(host.page.locator('#picker-count')).toContainText('3명');
  } finally {
    await closePlayers([host, guest]);
  }
});

// Every engine is still a stub (`notPorted`), so the server answers "아직 준비 중인 게임이에요." to
// any start. T154 ports a game the generic renderer draws; then this plays it to the results and
// both players return to the same lobby.
test.fixme('the picked game plays to its results and both return to the lobby', () => {});
