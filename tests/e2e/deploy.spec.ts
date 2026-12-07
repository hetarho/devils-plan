import { expect, test, type Page } from '@playwright/test';
import {
  addBot,
  closePlayers,
  enter,
  joinRoom,
  openCasualRoom,
  openPlayers,
  restartServer,
  roomTitle,
  startGame,
} from './players.ts';

// PLAY-14 and ARCH-9: a restart on the same database keeps the room, and a server with another build
// version makes an open page reload at its next screen change, not before.

test('a restart keeps the room and a new version reloads at the next screen change', async ({
  browser,
}) => {
  const [host, guest] = await openPlayers(browser, ['배포전', '배포후']);
  if (!host || !guest) throw new Error('two players');
  const title = roomTitle('배포');
  try {
    await enter(host.page, host.name);
    await enter(guest.page, guest.name);
    await openCasualRoom(host.page, title);
    await joinRoom(guest.page, title);

    let reloads = 0;
    host.page.on('load', () => {
      reloads += 1;
    });
    await restartServer(host.page, 'e2e-next');

    // Both pages reconnect to the restarted server and find the same room with both seats.
    for (const { page } of [host, guest]) {
      await expect(page.locator('#lobby-heading')).toHaveText(title);
      await expect(page.locator('#lobby-players')).toContainText(host.name);
      await expect(page.locator('#lobby-players')).toContainText(guest.name);
    }
    const listed = await host.page.request.get('/api/rooms');
    expect(JSON.stringify(await listed.json())).toContain(title);

    // The open page keeps its screen, the picker included, until it changes screen; leaving the
    // room for the room list loads the new build instead.
    await host.page.locator('#start-game').click();
    await expect(host.page.locator('#picker-heading')).toBeVisible();
    await host.page.locator('#close-picker').click();
    expect(reloads).toBe(0);
    await host.page.locator('[data-leave]').click();
    await expect.poll(() => reloads).toBe(1);
    await expect(host.page.locator('#rooms-heading')).toBeVisible();
  } finally {
    await restartServer(host.page, 'e2e').catch(() => undefined);
    await closePlayers([host, guest]);
  }
});

// ARCH-9: a restart while a game runs restores it with its timer re-armed; both pages stay in the same scene
// and the game moves on when both players are ready.
// Held until the room wraps the engine view with its turn key and round as the legacy server did
// (server.mjs runningMatch); apps/server/src/match/runtime.ts sends the bare view, the client's
// contract check drops it, and the page stays on the picker.
test.fixme('a restart in the middle of a game keeps the game running', async ({ browser }) => {
  const [host, guest] = await openPlayers(browser, ['진행방장', '진행손님']);
  if (!host || !guest) throw new Error('two players');
  const title = roomTitle('진행');
  try {
    await enter(host.page, host.name);
    await enter(guest.page, guest.name);
    await openCasualRoom(host.page, title);
    await joinRoom(guest.page, title);
    await addBot(host.page);
    await startGame(host.page, '달라진 그림 찾기');
    const ready = (page: Page) => page.getByRole('button', { name: '다 외웠어요' });
    for (const { page } of [host, guest]) await expect(ready(page)).toBeVisible();

    await restartServer(host.page, 'e2e');

    // The same build version reconnects without a reload, back into the scene that was running.
    for (const { page } of [host, guest]) await expect(ready(page)).toBeVisible();
    for (const { page } of [host, guest]) await ready(page).click();
    for (const { page } of [host, guest]) {
      await expect(page.getByText('가림막 뒤에서 소품을 바꾸는 중').first()).toBeVisible();
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
