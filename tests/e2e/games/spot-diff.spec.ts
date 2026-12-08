import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-10, GAMES-16, DESIGN-7 (ARCH-4): Spot the Difference. Both seats look at the same picture, wait for the blank,
// then put X marks on the altered picture privately. A seat's X marks show only on its own screen, the board keeps one
// size through the phases, and exactly five changed places are told.

const board = (page: Page) => page.locator('.spot-board');
const counter = (page: Page) => page.locator('.spot-counter-x');

test('look, wait through the blank, mark places privately and lock them', async ({ browser }) => {
  test.setTimeout(150_000);
  const { host, guest } = await startRoomGame(browser, '달라진 그림 찾기', { label: '달라' });
  try {
    const pages: Page[] = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByText('원래 그림을 기억하세요')).toBeVisible();
      await expect(board(page)).toHaveAttribute('data-phase', 'observe');
      // The canvas appears before the atlas loads and the first picture is drawn.
      await expect
        .poll(() =>
          board(page)
            .locator('canvas')
            .evaluate(
              (canvas: HTMLCanvasElement) =>
                canvas.getContext('2d')?.getImageData(canvas.width / 2, canvas.height / 2, 1, 1)
                  .data[3],
            ),
        )
        .toBe(255);
    }
    await host.page.evaluate(async () => {
      await document.fonts.ready;
    });
    const look = await board(host.page).boundingBox();

    for (const page of pages) {
      const ready = page.getByRole('button', { name: '다 외웠어요' });
      await ready.press('Enter');
      await expect(ready).toHaveCount(0);
    }
    for (const page of pages) {
      await expect(page.getByText('바뀐 곳에 X 표시하기')).toBeVisible({ timeout: 45_000 });
      await expect(page.locator('.spot-changes')).toHaveText('바뀐 곳 5곳');
      await expect(counter(page)).toHaveText('X 0/6');
    }
    // The board kept its size from the look to the marking.
    expect(await board(host.page).boundingBox()).toEqual(look);

    // A tap puts an X centred on it, and the X shows on the host's own picture only.
    const box = look;
    if (!box) throw new Error('board has no box');
    const at = { x: box.width * 0.4, y: box.height * 0.4 };
    await board(host.page).click({ position: at });
    await expect(counter(host.page)).toHaveText('X 1/6');
    await expect(host.page.locator('.spot-x')).toHaveCount(1);
    await expect(guest.page.locator('.spot-x')).toHaveCount(0);

    // A tap on the X takes it back.
    await board(host.page).click({ position: at });
    await expect(counter(host.page)).toHaveText('X 0/6');

    // The keyboard moves a visible cursor in steps and Enter puts an X.
    await board(host.page).focus();
    await host.page.keyboard.press('ArrowRight');
    await expect(host.page.locator('.spot-cursor')).toBeVisible();
    await host.page.keyboard.press('Enter');
    await expect(counter(host.page)).toHaveText('X 1/6');

    // Locking ends the marking for that seat; the other seat is still marking.
    await host.page.getByRole('button', { name: '표식 고정' }).press('Enter');
    await expect(host.page.getByText('표식을 남겼어요')).toBeVisible();
    await expect(guest.page.getByRole('button', { name: '표식 고정' })).toBeVisible();
    expect(await board(host.page).boundingBox()).toEqual(look);
  } finally {
    await closePlayers([host, guest]);
  }
});
