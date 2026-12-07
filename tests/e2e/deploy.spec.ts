import { expect, test } from '@playwright/test';
import {
  closePlayers,
  enter,
  joinRoom,
  openCasualRoom,
  openPlayers,
  restartServer,
  roomTitle,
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

// Needs a ported game (T154): restart while the game runs and both pages stay in it.
test.fixme('a restart in the middle of a game keeps the game running', () => {});
