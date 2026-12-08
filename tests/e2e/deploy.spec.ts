import { expect, test, type Page, type WebSocket } from '@playwright/test';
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

// A cached room can still be visible while its replacement socket is reconnecting.
async function waitForResumedRoom(
  page: Page,
  code: string,
  stage: 'lobby' | 'question',
  gameId?: string,
) {
  let resumed = false;
  const observe = (socket: WebSocket) => {
    socket.on('framereceived', ({ payload }) => {
      const message = JSON.parse(payload.toString()) as {
        type: string;
        view?: { code: string; stage: string; gameId?: string };
      };
      if (
        message.type === 'view' &&
        message.view?.code === code &&
        message.view.stage === stage &&
        (gameId === undefined || message.view.gameId === gameId)
      ) {
        resumed = true;
      }
    });
  };
  // Retry sockets can fail while the HTTP server is still starting. Keep watching for a resumed view.
  page.on('websocket', observe);
  try {
    await expect.poll(() => resumed, { timeout: 30_000 }).toBe(true);
  } finally {
    page.off('websocket', observe);
  }
}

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
    const code = await openCasualRoom(host.page, title);
    await joinRoom(guest.page, title);

    let reloads = 0;
    host.page.on('load', () => {
      reloads += 1;
    });
    const resumed = [host, guest].map(({ page }) => waitForResumedRoom(page, code, 'lobby'));
    await Promise.all([restartServer(host.page, 'e2e-next'), ...resumed]);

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
test('a restart in the middle of a game keeps the game running', async ({ browser }) => {
  const [host, guest] = await openPlayers(browser, ['진행방장', '진행손님']);
  if (!host || !guest) throw new Error('two players');
  const title = roomTitle('진행');
  try {
    await enter(host.page, host.name);
    await enter(guest.page, guest.name);
    const code = await openCasualRoom(host.page, title);
    await joinRoom(guest.page, title);
    await addBot(host.page);
    await startGame(host.page, '달라진 그림 찾기');
    const ready = (page: Page) => page.getByRole('button', { name: '다 외웠어요' });
    for (const { page } of [host, guest]) await expect(ready(page)).toBeVisible();

    const resumed = [host, guest].map(({ page }) =>
      waitForResumedRoom(page, code, 'question', 'spot-diff'),
    );
    await Promise.all([restartServer(host.page, 'e2e'), ...resumed]);

    // Each resumed player can take an action in the same scene and both see it advance.
    for (const { page } of [host, guest]) await expect(ready(page)).toBeVisible();
    await ready(host.page).click();
    await expect(host.page.locator('.spot-status')).toContainText('다른 참가자를 기다리는 중');
    await ready(guest.page).click();
    // Both pages leave the look for the blank (or already the marking) together.
    await Promise.all(
      [host, guest].map(({ page }) =>
        expect(page.locator('.spot-board')).toHaveAttribute('data-phase', /^(curtain|mark)$/),
      ),
    );
  } finally {
    await closePlayers([host, guest]);
  }
});
