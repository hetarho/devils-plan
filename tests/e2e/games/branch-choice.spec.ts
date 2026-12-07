import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-7 and GAMES-12: Either Or private votes and the full match through the shared Garden stage.

async function puzzleAnswer(page: Page, code: string, stage: 'cubes' | 'rectangles', round = 1) {
  let answer: number | undefined;
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `/__e2e/either-or-answer?code=${code}&stage=${stage}&round=${String(round)}`,
      );
      if (response.ok()) ({ answer } = (await response.json()) as { answer: number });
      return answer;
    })
    .toBeDefined();
  return String(answer);
}

async function solveCubes(page: Page, code: string) {
  await page
    .getByRole('spinbutton', { name: '큐브 수' })
    .fill(await puzzleAnswer(page, code, 'cubes'));
  await page.getByRole('button', { name: '입력', exact: true }).click();
}

async function vote(pages: Page[], name: RegExp) {
  for (const page of pages) await page.getByRole('button', { name }).click();
}

test('both seats cast the first two private votes and the table moves on together', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { host, guest, code } = await startRoomGame(browser, '양자택일', { label: '양택' });
  try {
    const pages = [host.page, guest.page];

    // Choice 1: reserve bonus or insurance. Each seat picks on its own terminal; the pick is acknowledged privately.
    for (const page of pages)
      await expect(page.getByText('선택 1 · 성과금 또는 보험금')).toBeVisible();
    await host.page.getByRole('button', { name: /^성과금/ }).click();
    await expect(host.page.getByText(/'성과금' 선택 완료/)).toBeVisible();
    await expect(guest.page.getByText(/'성과금' 선택 완료/)).toHaveCount(0);
    await guest.page.getByRole('button', { name: /^보험금/ }).click();

    // The cube stage sits between choices 1 and 2. Use the test fixture's answer through the real form.
    for (const page of pages) {
      await expect(page.getByRole('heading', { name: /미니게임 1 · 큐브 세기/ })).toBeVisible();
    }
    await solveCubes(host.page, code);

    // When only one participant remains unsolved, both sessions open choice 2.
    for (const page of pages) {
      await expect(page.getByText('선택 2 · 팀 또는 개인')).toBeVisible({ timeout: 30_000 });
    }
    for (const page of pages) await page.getByRole('button', { name: /^개인/ }).click();

    // Choice 2 settles for both seats: the next stage replaces the team-or-solo vote on both screens.
    for (const page of pages) {
      await expect(page.getByText('선택 2 · 팀 또는 개인')).toHaveCount(0, { timeout: 30_000 });
    }
  } finally {
    await closePlayers([host, guest]);
  }
});

test('Garden carries draft order and points into the final Either Or result', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { host, guest, code } = await startRoomGame(browser, '양자택일', { label: '정원' });
  const pages = [host.page, guest.page];
  for (const page of pages) page.setDefaultTimeout(15_000);
  try {
    await vote(pages, /^성과금/);
    await solveCubes(host.page, code);
    await vote(pages, /^개인/);

    // One player wins the rectangles stage, so the draft has different incoming scores.
    for (let round = 1; round <= 2; round += 1) {
      await host.page.getByRole('button', { name: '버저 누르기' }).click();
      await host.page
        .getByLabel('네모 개수')
        .fill(await puzzleAnswer(host.page, code, 'rectangles', round));
      await host.page.getByRole('button', { name: '말하기' }).click();
    }
    await vote(pages, /^안전/);
    await vote(pages, /^개인의 이익/);
    await vote(pages, /^점수/);

    // The lower score drafts first, even though the other seat solved the cube stage first.
    for (const page of pages) {
      const order = page.getByRole('list', { name: '차례 순서' });
      await expect(order.getByRole('listitem').nth(0)).toContainText(guest.name);
      await expect(order.getByRole('listitem').nth(0)).toContainText('우선권 2');
      await expect(order.getByRole('listitem').nth(1)).toContainText(host.name);
      await expect(order.getByRole('listitem').nth(1)).toContainText('우선권 1');
    }
    for (const [page, tile] of [
      [guest.page, '3번 타일'],
      [host.page, '4번 타일'],
    ] as const) {
      await page.getByRole('button', { name: tile, exact: true }).click();
      await page.getByRole('button', { name: '이 타일 고르기' }).click();
    }
    await vote(pages, /^방어/);
    await vote(pages, /^견제/);
    await vote(pages, /^가로수/);

    const park = (page: Page) => page.getByLabel(/^공원 판\./);
    const tree = (page: Page) => page.getByRole('button', { name: '가로수 놓기', exact: true });
    await guest.page.getByRole('button', { name: '가로수 들기' }).click();
    await tree(guest.page).click();
    await host.page.getByRole('button', { name: '가로수 들기' }).click();
    await expect(host.page.getByText(/이미 차 있거나 공원 밖이에요/)).toBeVisible();
    await expect(tree(host.page)).toBeDisabled();
    await park(host.page).press('ArrowLeft');
    await tree(host.page).click();

    // One seat places with Enter, the other confirms with a pointer.
    await guest.page.getByRole('button', { name: '3번 타일 들기' }).click();
    for (const key of ['ArrowUp', 'ArrowUp', 'ArrowUp', 'Enter']) {
      await park(guest.page).press(key);
    }
    await host.page.getByRole('button', { name: '4번 타일 들기' }).click();
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown']) {
      await park(host.page).press(key);
    }
    await host.page.getByRole('button', { name: '여기에 놓기' }).click();

    await Promise.all(
      pages.map((page) =>
        expect(page.getByText('2명이 배치에 성공했어요.', { exact: true })).toBeVisible(),
      ),
    );
    for (const page of pages) {
      await expect(page.getByRole('heading', { name: /선택 9 ·/ })).toBeVisible();
      const scores = page.getByLabel('승점 현황');
      await expect(scores.locator('.match-cell').filter({ hasText: host.name })).toContainText(
        '20점',
      );
      await expect(scores.locator('.match-cell').filter({ hasText: guest.name })).toContainText(
        '9점',
      );
    }
    await vote(pages, /^(1명|그대로)/);
    await vote(pages, /^계단 방식/);

    // A draw deals again. Continue playing any new duel until both seats have a final ranking.
    const endings = pages.map((page) => page.locator('#standings'));
    const mark = (page: Page) => page.getByRole('button', { name: '두 장 확정' });
    const skipToken = (page: Page) => page.getByRole('button', { name: '쓰지 않기' });
    const next = async () => {
      for (const page of pages) {
        if (await skipToken(page).isVisible()) return 'token';
      }
      if (await endings[0].isVisible()) return 'finished';
      if (await host.page.getByRole('button', { name: 'A', exact: true }).isVisible())
        return 'duel';
      return undefined;
    };
    for (let duel = 0; duel < 8; duel += 1) {
      let step: Awaited<ReturnType<typeof next>>;
      await expect.poll(async () => (step = await next()), { timeout: 60_000 }).toBeDefined();
      if (step === 'finished') break;
      if (step === 'token') {
        for (const page of pages) {
          if (await skipToken(page).isVisible()) await skipToken(page).click();
        }
        break;
      }
      for (const [page, letters] of [
        [host.page, ['A', 'B']],
        [guest.page, ['C', 'D']],
      ] as const) {
        for (const letter of letters) {
          await page.getByRole('button', { name: letter, exact: true }).click();
        }
        await mark(page).click();
      }
    }
    for (const ranking of endings) {
      await expect(ranking).toContainText(host.name);
      await expect(ranking).toContainText(guest.name);
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
