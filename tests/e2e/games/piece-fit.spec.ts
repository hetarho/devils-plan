import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Piece Puzzle. Each seat fits eight pieces into its own frame, by pressing a piece and then a
// place in the frame. Nothing confirms the shape before the buzzer: a buzz on unfinished work passes nobody and
// costs nothing, and the other seat sees only the finish order.

test('a piece is placed in the frame, an early buzz passes nobody and the other seat sees only the order', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '피스 퍼즐', { label: '피스' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByLabel('조립 틀', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '조각 1', exact: true })).toBeVisible();
    }

    // Turn piece one, then press it and the free places of the frame until one takes it.
    await host.page.getByRole('button', { name: '1번 돌리기' }).click();
    const places = host.page.getByRole('button', { name: /^자리 \d+$/ });
    const total = await places.count();
    expect(total).toBeGreaterThan(0);
    const placed = host.page.getByRole('button', { name: '조각 1 · 판에 놓임' });
    for (let at = 0; at < total && !(await placed.isVisible()); at += 1) {
      await host.page.getByRole('button', { name: /^조각 1/ }).click();
      await places.nth(at).click();
    }
    await expect(placed).toBeVisible({ timeout: 10_000 });

    // The buzzer on unfinished work only says the frame is not complete.
    await host.page.getByRole('button', { name: '버저 누르기' }).click();
    await expect(host.page.locator('.match-help')).toContainText('아직 완성이 아니에요.');
    await expect(host.page.getByRole('button', { name: '버저 누르기' })).toBeVisible();

    // The other seat sees nobody finished and none of the host's placements.
    await expect(guest.page.getByLabel('완성 순서')).toContainText('조립 중');
    await expect(guest.page.getByLabel('완성 순서')).not.toContainText('번째 완성');
    await expect(guest.page.getByRole('button', { name: '조각 1 · 판에 놓임' })).toHaveCount(0);
    await expect(guest.page.locator('.match-help')).not.toContainText('아직 완성이 아니에요.');
  } finally {
    await closePlayers([host, guest]);
  }
});
