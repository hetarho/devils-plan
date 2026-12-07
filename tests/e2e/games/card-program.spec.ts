import { expect, test, type Page } from '@playwright/test';
import {
  closePlayers,
  enter,
  joinRoom,
  openCasualRoom,
  roomTitle,
  startGame,
  startRoomGame,
  type Player,
} from '../players.ts';

// GAMES-18, DESIGN-5 (ARCH-4): Card Janggi programming. A seat drags an available movement card to a numbered slot,
// moves a placed card to another slot (an exchange between two occupied slots) and returns it to the hand. The same
// actions work by tapping a card and then its destination. The order stays private to its seat.

const hand = (page: Page) =>
  page.locator('section[data-match-style="janggi-hand"] button.match-draggable:enabled');
const slot = (page: Page, number: number) =>
  page.getByRole('button', { name: new RegExp(`^${String(number)}번 슬롯`) });

/** Presses on the source, moves in steps so the renderer sees a drag, and releases over the target. */
async function drag(page: Page, source: ReturnType<Page['locator']>, target: typeof source) {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('drag ends are not on screen');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
}

test('cards are dragged to slots, exchanged between slots and returned to the hand, all privately', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { host, guest } = await startRoomGame(browser, '카드 장기', { label: '장기' });
  try {
    const page = host.page;
    await expect(page.getByText('이동 카드 순서 만들기')).toBeVisible();
    await expect(page.getByLabel('장기판')).toBeVisible();
    await expect(page.getByText(/^나만 보는 이동 카드 · 0\//)).toBeVisible();

    // Drag a hand card to the first slot, then another to the second.
    await expect(slot(page, 1)).toHaveAccessibleName(/비어 있음/);
    await drag(page, hand(page).first(), slot(page, 1));
    await expect(slot(page, 1)).not.toHaveAccessibleName(/비어 있음/);
    await expect(page.getByText(/^나만 보는 이동 카드 · 1\//)).toBeVisible();
    await drag(page, hand(page).first(), slot(page, 2));
    await expect(slot(page, 2)).not.toHaveAccessibleName(/비어 있음/);
    const first = await slot(page, 1).getAttribute('aria-label');
    const second = await slot(page, 2).getAttribute('aria-label');
    const name = (label: string | null) => (label ?? '').replace(/^\d번 슬롯 · /, '');

    // Moving a card between two occupied slots exchanges them.
    await drag(page, slot(page, 1), slot(page, 2));
    await expect(slot(page, 1)).toHaveAccessibleName(new RegExp(`^1번 슬롯 · ${name(second)}`));
    await expect(slot(page, 2)).toHaveAccessibleName(new RegExp(`^2번 슬롯 · ${name(first)}`));

    // The order is private: the other seat's own queue is still empty.
    await expect(slot(guest.page, 1)).toHaveAccessibleName(/비어 있음/);

    // Dropping a placed card on the return control puts it back in the hand.
    await drag(page, slot(page, 2), page.getByRole('button', { name: /^카드 빼기/ }));
    await expect(page.getByText(/^나만 보는 이동 카드 · 1\//)).toBeVisible();
    await expect(slot(page, 2)).toHaveAccessibleName(/비어 있음/);
  } finally {
    await closePlayers([host, guest]);
  }
});

test('on a touch screen a tapped card goes to the tapped slot and a tapped slot returns to the hand', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const title = roomTitle('장기터치');
  const contexts = await Promise.all(
    ['장기터치방장', '장기터치손님'].map(async (name, index): Promise<Player> => {
      const context = await browser.newContext({
        hasTouch: true,
        isMobile: index === 0,
        viewport: index === 0 ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      });
      const page = await context.newPage();
      await page.goto('/');
      return { name, context, page };
    }),
  );
  const [host, guest] = contexts;
  if (!host || !guest) throw new Error('two players');
  try {
    await enter(host.page, host.name);
    await enter(guest.page, guest.name);
    await openCasualRoom(host.page, title);
    await joinRoom(guest.page, title);
    await startGame(host.page, '카드 장기');
    const page = host.page;
    await expect(page.getByText('이동 카드 순서 만들기')).toBeVisible();

    // Tap a card, then a slot.
    await hand(page).first().tap();
    await slot(page, 1).tap();
    await expect(slot(page, 1)).not.toHaveAccessibleName(/비어 있음/);
    await expect(page.getByText(/^나만 보는 이동 카드 · 1\//)).toBeVisible();

    // Tap the placed card, then the return control.
    await slot(page, 1).tap();
    await page.getByRole('button', { name: /^카드 빼기/ }).tap();
    await expect(slot(page, 1)).toHaveAccessibleName(/비어 있음/);
  } finally {
    await closePlayers(contexts);
  }
});
