import { expect, test } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Color Link. Seats take turns placing a coloured end on a free square of the shared grid; the
// first turn places one end only. The next seat sees the placement at once and may declare the grid impossible
// before placing its own pieces. The proof of a path is the later step.

test('a placed colour end shows on both screens and turns the move over to the other seat', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { host, guest } = await startRoomGame(browser, '컬러 링크', { label: '컬러' });
  try {
    const pages = [host, guest];
    for (const { page } of pages) {
      await expect(page.getByLabel(/^연결판 · 1라운드/)).toBeVisible();
    }

    // The first seat is drawn: it alone has the placement controls.
    const placing = /^색 말 놓기 · 0\/1$/;
    await expect
      .poll(
        async () =>
          (await host.page.getByText(placing).count()) +
          (await guest.page.getByText(placing).count()),
      )
      .toBe(1);
    const first = (await host.page.getByText(placing).count()) ? host : guest;
    const second = first === host ? guest : host;
    await expect(second.page.getByText(placing)).toHaveCount(0);
    await expect(second.page.getByRole('button', { name: '불가능 선언' })).toHaveCount(0);

    // Press a colour, then a free square: the end appears on both screens.
    const ends = (page: typeof host.page) => page.getByRole('img', { name: / 말$/ });
    const before = await ends(first.page).count();
    await first.page
      .locator('section.match-controls button.match-draggable:enabled')
      .first()
      .click();
    await first.page
      .getByRole('button', { name: /^\d+행 \d+열$/ })
      .first()
      .click();
    for (const { page } of pages) {
      await expect(ends(page)).toHaveCount(before + 1);
    }

    // The turn passes to the other seat, which may place or declare the grid impossible.
    const nextPlacement = /^색 말 놓기 · 0\/2$/;
    await expect(second.page.getByText(nextPlacement)).toBeVisible();
    await expect(second.page.getByRole('button', { name: '불가능 선언' })).toBeVisible();
    await expect(first.page.getByText(nextPlacement)).toHaveCount(0);
  } finally {
    await closePlayers([host, guest]);
  }
});
