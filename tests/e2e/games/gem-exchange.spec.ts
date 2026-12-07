import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Gem Black Market. Two players seal a first-player auction with their pieces; once it is
// settled (a tie goes to a lot) both see the exchange order and the three buyer trays with the bin.

test('both seats seal the first-player auction and the exchange table opens for both', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest } = await startRoomGame(browser, '보석 암시장', { label: '암시장' });
  try {
    const pages = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByText('1라운드 선 플레이어 · 비공개 피스 경매')).toBeVisible();
    }

    // Each seat seals its own bid; the other seat only learns that it is waiting.
    await host.page.getByRole('button', { name: '피스 0개 걸기' }).click();
    await expect(
      host.page.getByText('입찰을 봉인했어요. 다른 참가자를 기다리는 중이에요.'),
    ).toBeVisible();
    await guest.page.getByRole('button', { name: '피스 0개 걸기' }).click();

    // The deadlock is settled by lot and the exchange order appears for both, with the three buyer trays and the bin.
    for (const page of pages) {
      await expect(page.getByRole('list', { name: /이번 라운드 교환 순서/ })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.locator('.gem-slot[data-place]')).toHaveCount(4);
    }

    // The seat whose turn it is can swap with a market place; the other seat has no swap button.
    const swaps = (page: typeof host.page) => page.getByRole('button', { name: /카드와 교환$/ });
    const turn = (await swaps(host.page).count()) > 0 ? host : guest;
    const other = turn === host ? guest : host;
    await expect(swaps(other.page)).toHaveCount(0);
    await swaps(turn.page).first().click();
    await expect(swaps(turn.page)).toHaveCount(0);
  } finally {
    await closePlayers([host, guest]);
  }
});
