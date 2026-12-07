import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Memory Poker. Two seats vote the duel mode, the challenger names the opponent, both watch the
// 16 cards, then each places two markers on the hidden cards. A seat's markers stay private until both have locked.

test('both seats see the cards, mark two each in private and the duel is revealed to both', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { host, guest } = await startRoomGame(browser, '기억 포커', { label: '기억' });
  try {
    const pages: Page[] = [host.page, guest.page];
    for (const page of pages) await expect(page.getByText('대결 방식 고르기')).toBeVisible();

    // Both vote for naming; the challenger at the bottom of the ladder then names the one opponent.
    for (const page of pages) await page.getByRole('button', { name: /^지목 방식/ }).click();
    const naming = (page: Page) => page.getByRole('button', { name: /^\d위 / });
    await expect
      .poll(async () => (await naming(host.page).count()) + (await naming(guest.page).count()), {
        timeout: 60_000,
      })
      .toBe(1);
    const challenger = (await naming(host.page).count()) ? host.page : guest.page;
    await naming(challenger).first().click();

    // The faces are open to both seats while they are memorised: no marker can be placed yet.
    for (const page of pages) {
      await expect(page.getByText('카드 위치를 기억하세요')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: '내 말' })).toHaveCount(0);
    }

    // The cards turn over; each seat marks two places, and only its own markers show on its screen.
    for (const page of pages) {
      await expect(page.getByText('고를 카드 두 장에 말 놓기')).toBeVisible({ timeout: 90_000 });
    }
    const place = (page: Page, letter: string) =>
      page.getByRole('button', { name: letter, exact: true });
    await place(host.page, 'A').click();
    await place(host.page, 'B').click();
    await expect(host.page.getByRole('button', { name: /^[AB] · 내 말$/ })).toHaveCount(2);
    await expect(guest.page.getByRole('button', { name: /내 말/ })).toHaveCount(0);
    await expect(guest.page.getByText('내 말 · 2개 남음')).toBeVisible();

    await host.page.getByRole('button', { name: '두 장 확정' }).click();
    await place(guest.page, 'C').click();
    await place(guest.page, 'D').click();
    await guest.page.getByRole('button', { name: '두 장 확정' }).click();

    // Both locked: the result opens on both screens and names each seat's final hand.
    for (const page of pages) {
      await expect(page.getByText('기억 포커 · 대결 결과')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(new RegExp(`${host.name} · `)).first()).toBeVisible();
      await expect(page.getByText(new RegExp(`${guest.name} · `)).first()).toBeVisible();
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
