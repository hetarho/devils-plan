import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-19, DESIGN-8 (ARCH-4): Symmetry Puzzle on a private free bench. A piece moves by drag or by the arrow keys
// and turns by the dock buttons; a colour tab switches sets and each seat's bench reaches no other seat. A buzz on
// unfinished work passes nobody and costs nothing, and nothing on the screen says whether a colour is done.

const piece = (page: Page, label: string, number: number) =>
  page.getByRole('button', { name: `${label} 조각 ${String(number)}`, exact: true });
const pose = (page: Page, label: string, number: number) =>
  piece(page, label, number).getAttribute('transform');

test('pieces move by drag and keys, turn by the dock, benches stay private and an early buzz passes nobody', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { host, guest } = await startRoomGame(browser, '대칭 퍼즐', { label: '대칭' });
  try {
    const page = host.page;
    for (const { page: own } of [host, guest]) {
      await expect(own.getByLabel('내 조각 작업대')).toBeVisible();
      await expect(piece(own, '파랑', 1)).toBeVisible();
      await expect(own.getByRole('button', { name: '버저 누르기' })).toBeVisible();
    }
    // Nothing tells a symmetric shape from any other: no axis, no target outline, no completion mark.
    await expect(page.getByText(/대칭축|목표 윤곽|완성 표시/)).toHaveCount(0);

    const start = await pose(page, '파랑', 1);
    const guestStart = await pose(guest.page, '파랑', 1);

    // A mouse drag moves the piece anywhere on the bench.
    const box = await piece(page, '파랑', 1).boundingBox();
    if (!box) throw new Error('piece is not on screen');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 20, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => pose(page, '파랑', 1)).not.toBe(start);

    // The arrow keys move the focused piece, and a dock button turns it by a step.
    const dragged = await pose(page, '파랑', 1);
    await piece(page, '파랑', 1).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => pose(page, '파랑', 1)).not.toBe(dragged);
    const moved = await pose(page, '파랑', 1);
    await page.getByRole('button', { name: '선택한 조각 오른쪽으로 15도 회전' }).click();
    await expect.poll(() => pose(page, '파랑', 1)).not.toBe(moved);

    // Each seat has its own bench: the other seat's piece did not move.
    expect(await pose(guest.page, '파랑', 1)).toBe(guestStart);

    // The colour tabs switch the set and the pieces take the set's colour in their names.
    await page.getByRole('button', { name: '빨강', exact: true }).click();
    await expect(piece(page, '빨강', 1)).toBeVisible();
    await page.getByRole('button', { name: '파랑', exact: true }).click();
    await expect(piece(page, '파랑', 1)).toBeVisible();

    // A buzz on unfinished work only says so; the seat stays in the race and the other seat sees no finisher.
    await page.getByRole('button', { name: '버저 누르기' }).click();
    await expect(page.getByText('아직 통과가 아니에요.')).toBeVisible();
    await expect(page.getByRole('button', { name: '버저 누르기' })).toBeVisible();
    await expect(guest.page.getByText('아직 통과가 아니에요.')).toHaveCount(0);
    await expect(guest.page.getByRole('button', { name: '버저 누르기' })).toBeVisible();
  } finally {
    await closePlayers([host, guest]);
  }
});
