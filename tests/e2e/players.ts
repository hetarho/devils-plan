import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

// Players for the room specs: each player is its own browser context, so each keeps its own device ID
// and seat tokens in localStorage, as separate devices do (ARCH-8, PLAY-13).

export interface Player {
  name: string;
  context: BrowserContext;
  page: Page;
}

/** Opens one context per name, each on the entry screen. */
export async function openPlayers(browser: Browser, names: string[]): Promise<Player[]> {
  return Promise.all(
    names.map(async (name) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto('/');
      return { name, context, page };
    }),
  );
}

export async function closePlayers(players: Player[]) {
  await Promise.all(players.map((player) => player.context.close()));
}

/** Types the player ID and moves on to the room list. */
export async function enter(page: Page, name: string) {
  await page.locator('#player-name').fill(name);
  await page.getByRole('button', { name: '방 목록으로' }).click();
  await expect(page.locator('#rooms-heading')).toBeVisible();
}

/** Opens a casual room with the title and returns its code from the lobby. */
export async function openCasualRoom(page: Page, title: string): Promise<string> {
  await page.locator('[data-mode="casual"]').click();
  await page.locator('#room-name').fill(title);
  await page.getByRole('button', { name: '방 만들기' }).click();
  await expect(page.locator('#lobby-heading')).toHaveText(title);
  return (await page.locator('#lobby-code').innerText()).trim();
}

/** Joins the listed room from the room list. */
export async function joinRoom(page: Page, title: string) {
  await page.getByRole('button', { name: `${title} 입장` }).click();
  await expect(page.locator('#lobby-heading')).toHaveText(title);
}

/** A room title no other spec shares, since every spec runs against the same server. */
export const roomTitle = (label: string) =>
  `${label}${String(Date.now() % 100_000).padStart(5, '0')}`;

/** Stops the server and starts it again on the same database with this build version. */
export async function restartServer(page: Page, version: string) {
  const response = await page.request.post(`/__e2e/restart?version=${encodeURIComponent(version)}`);
  expect(response.status()).toBe(204);
}
