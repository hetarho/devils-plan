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
      const context = await browser.newContext({ reducedMotion: 'reduce' });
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
  const input = page.locator('#player-name');
  await input.fill(name);
  await expect(input).toHaveValue(name);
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

/** The host adds one computer seat in the lobby. */
export async function addBot(page: Page) {
  await page
    .getByRole('button', { name: /번 자리 봇 추가$/ })
    .first()
    .click();
  await expect(page.getByRole('button', { name: /번 자리 봇 빼기$/ })).toHaveCount(1);
}

/** The two bundles of the picker's first step by their titles (GAMES-23). */
export const BUNDLE_TITLES = { season3: '데블스 플랜 3', legend: '1·2 레전드 게임' } as const;

/**
 * The host picks a bundle (데블스 플랜 3 unless `bundle` says otherwise) and a game by its catalogue name,
 * which opens its settings, and starts it (GAMES-2).
 */
export async function startGame(
  page: Page,
  game: string,
  options: { bundle?: keyof typeof BUNDLE_TITLES } = {},
) {
  await page.locator('#start-game').click();
  await expect(page.locator('#picker-heading')).toBeVisible();
  await page.getByRole('button', { name: BUNDLE_TITLES[options.bundle ?? 'season3'] }).click();
  await expect(page.locator('#games-heading')).toBeVisible();
  await page.getByRole('button', { name: game, exact: true }).click();
  await expect(page.locator('#setup-heading')).toHaveText(game);
  await page.getByRole('button', { name: '선택한 게임 시작' }).click();
}

/**
 * Plays Spot the Difference (spot-diff) to its result without finding anything: in each scene the player says
 * it has memorised the table and locks an empty set of markers. A computer seat in the room finds some places,
 * so the three scenes never end in a tie on the elimination line.
 */
export async function playSpotToResults(page: Page) {
  const ready = page.getByRole('button', { name: '다 외웠어요' });
  const lock = page.getByRole('button', { name: '표식 고정' });
  const standings = page.locator('#standings');
  const deadline = Date.now() + 150_000;
  while (!(await standings.isVisible())) {
    if (Date.now() > deadline) throw new Error('spot-diff did not reach its result');
    // The move buttons keep a call-to-action animation, so they never count as stable for a click.
    const button = (await ready.isVisible()) ? ready : (await lock.isVisible()) ? lock : null;
    if (button) await button.click({ force: true, timeout: 5_000 }).catch(() => undefined);
    else await page.waitForTimeout(250);
  }
}

/**
 * Two players in one casual room: the host opens it, the guest joins, the host optionally adds computer seats
 * and starts the game with its catalogue name. Both pages are then on the game screen.
 */
export async function startRoomGame(
  browser: Browser,
  game: string,
  options: { label: string; bots?: number; bundle?: keyof typeof BUNDLE_TITLES },
): Promise<{ host: Player; guest: Player; title: string; code: string }> {
  const [host, guest] = await openPlayers(browser, [
    `${options.label}방장`,
    `${options.label}손님`,
  ]);
  if (!host || !guest) throw new Error('two players');
  const title = roomTitle(options.label);
  let code: string;
  try {
    await enter(host.page, host.name);
    await enter(guest.page, guest.name);
    code = await openCasualRoom(host.page, title);
    await joinRoom(guest.page, title);
    for (let bot = 0; bot < (options.bots ?? 0); bot += 1) await addBot(host.page);
    await startGame(host.page, game, options.bundle ? { bundle: options.bundle } : {});
  } catch (error) {
    await closePlayers([host, guest]);
    throw error;
  }
  return { host, guest, title, code };
}
