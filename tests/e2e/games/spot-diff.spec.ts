import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-10, GAMES-16, DESIGN-7 (ARCH-4): Spot the Difference. Both seats look at the same picture, wait for the blank,
// then put X marks on the altered picture privately. A seat's X marks show only on its own screen, the board keeps one
// size through the phases, and exactly five changed places are told. T316: the layered campsite is composited on one
// canvas, and at 390×664, 768×1024 and 1280×800 the board keeps one box through the look, the blank, the marking and
// the review, with no page scroll, no inner scroll area and the action button in view.

const board = (page: Page) => page.locator('.spot-board');
const counter = (page: Page) => page.locator('.spot-counter-x');

type Box = { x: number; y: number; width: number; height: number } | null;
// DESIGN-7 sizes, the last one left on for the rest of the test.
const SIZES = [
  { width: 390, height: 664 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
] as const;

/** One frame per size in this phase: the board's box per size is the same in every phase, nothing scrolls. */
async function frames(page: Page, phase: string, boxes: Map<string, Box>, info: TestInfo) {
  await expect(board(page)).toHaveAttribute('data-phase', phase);
  for (const size of SIZES) {
    const name = `${String(size.width)}x${String(size.height)}`;
    await page.setViewportSize(size);
    // The shell measures its fit after a resize; read the board once two reads 100 ms apart agree.
    let box: Box = null;
    for (let read = 0; read < 30; read += 1) {
      const before = await board(page).boundingBox();
      await page.waitForTimeout(100);
      box = await board(page).boundingBox();
      if (JSON.stringify(box) === JSON.stringify(before)) break;
    }
    if (boxes.has(name)) expect(box, `${phase} ${name}`).toEqual(boxes.get(name));
    else boxes.set(name, box);
    const layout = await page.evaluate(() => {
      const root = document.scrollingElement ?? document.documentElement;
      const scrolls = [...document.querySelectorAll('body *')].filter((node) => {
        const style = getComputedStyle(node);
        const scrollable = /(auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`);
        return (
          scrollable &&
          (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1)
        );
      });
      return {
        page: root.scrollHeight > innerHeight + 1 || root.scrollWidth > innerWidth + 1,
        inner: scrolls.map((node) => node.className),
      };
    });
    expect(layout.page, `${phase} ${name} page scroll`).toBe(false);
    expect(layout.inner, `${phase} ${name} inner scroll`).toEqual([]);
    const button = page.locator('.spot-button');
    if ((await button.count()) > 0) await expect(button).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`spot-${phase}-${name}.png`) });
  }
  await expect(board(page)).toHaveAttribute('data-phase', phase);
}

test('look, wait through the blank, mark places privately and lock them', async ({
  browser,
}, info) => {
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
    const boxes = new Map<string, Box>();
    await frames(host.page, 'observe', boxes, info);
    const look = await board(host.page).boundingBox();

    for (const page of pages) {
      const ready = page.getByRole('button', { name: '다 외웠어요' });
      await ready.press('Enter');
      await expect(ready).toHaveCount(0);
    }
    // The blank lasts 10 s: its frames are taken at once.
    await frames(host.page, 'curtain', boxes, info);
    for (const page of pages) {
      await expect(page.getByText('바뀐 곳에 X 표시하기')).toBeVisible({ timeout: 45_000 });
      await expect(page.locator('.spot-changes')).toHaveText('바뀐 곳 5곳');
      await expect(counter(page)).toHaveText('X 0/6');
    }
    // The board kept its size from the look to the marking.
    await frames(host.page, 'mark', boxes, info);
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

    // The guest locks too: the review circles the five changed things on the same board.
    await guest.page.getByRole('button', { name: '표식 고정' }).press('Enter');
    await expect(board(host.page)).toHaveAttribute('data-phase', 'review');
    await expect(host.page.locator('.spot-place')).toHaveCount(5);
    const shown = await board(host.page).boundingBox();
    if (!shown) throw new Error('board has no box');
    for (const place of await host.page.locator('.spot-place').all()) {
      const at = await place.boundingBox();
      if (!at) throw new Error('place has no box');
      const centre = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
      expect(centre.x).toBeGreaterThanOrEqual(shown.x);
      expect(centre.x).toBeLessThanOrEqual(shown.x + shown.width);
      expect(centre.y).toBeGreaterThanOrEqual(shown.y);
      expect(centre.y).toBeLessThanOrEqual(shown.y + shown.height);
    }
    // The review lasts 4.5 s; its frames come last.
    await frames(host.page, 'review', boxes, info);
  } finally {
    await closePlayers([host, guest]);
  }
});
