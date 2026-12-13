import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4, hidword report): Hidden Word. Each seat takes its own envelope and hides one word from it.
// The hidden word stays on its owner's screen; the presenter then gives a hint word that both seats see.

test('each seat hides its own word, the other never sees it and the presenter hint reaches both', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { host, guest } = await startRoomGame(browser, '히든 워드', { label: '단어' });
  try {
    const pages: Page[] = [host.page, guest.page];
    const [hostSize, guestSize] = pages.map((page) => page.viewportSize());
    await host.page.setViewportSize({ width: 390, height: 664 });
    await guest.page.setViewportSize({ width: 844, height: 390 });
    for (const page of pages) {
      await expect(page.getByRole('heading', { name: '연습 시간' })).toBeVisible();
      await expect(page.locator('#answer-clock')).toBeVisible();
      await expect(page.getByRole('button', { name: /번 봉투/ })).toHaveCount(0);
      await expect(page.getByLabel('테스트할 정답')).toBeVisible();
      await expect(page.getByLabel('테스트할 문제')).toBeVisible();
      await expect(page.getByRole('button', { name: '점수 확인' })).toBeVisible();
      await expect(page.getByRole('button', { name: '연습 완료' })).toBeVisible();
    }
    await host.page.getByLabel('테스트할 정답').fill('냄비');
    await host.page.getByLabel('테스트할 문제').fill('주전자');
    await host.page.getByRole('button', { name: '점수 확인' }).click();
    const history = host.page.getByLabel('내 연습 기록');
    await expect(history).toContainText('냄비 → 주전자');
    await expect(history).toContainText(/\d+\.\d%/);
    await expect(guest.page.getByLabel('내 연습 기록')).toHaveCount(0);

    await host.page.getByRole('button', { name: '연습 완료' }).click();
    await expect(host.page.locator('.match-help')).toHaveText(
      '다른 참가자가 연습을 마치기를 기다리고 있어요.',
    );
    await expect(host.page.getByLabel('테스트할 정답')).toHaveCount(0);
    await expect(guest.page.getByRole('heading', { name: '연습 시간' })).toBeVisible();
    await guest.page.getByRole('button', { name: '연습 완료' }).click();
    for (const page of pages) await expect(page.getByText('봉투 고르기')).toBeVisible();
    if (hostSize) await host.page.setViewportSize(hostSize);
    if (guestSize) await guest.page.setViewportSize(guestSize);

    // Two different envelopes: the one the host takes is no longer offered to the guest.
    await host.page.getByRole('button', { name: '1번 봉투' }).click();
    await expect(guest.page.getByRole('button', { name: '1번 봉투' })).toHaveCount(0);
    await guest.page.getByRole('button', { name: '2번 봉투' }).click();

    // Each seat sees only the words of its own envelope and hides one of them.
    const chosen: string[] = [];
    for (const { page } of [host, guest]) {
      await expect(page.getByText(/비밀 단어 고르기/).first()).toBeVisible({ timeout: 30_000 });
      await expect(page.getByLabel('테스트할 정답')).toHaveCount(0);
      await expect(page.getByLabel('테스트할 문제')).toHaveCount(0);
      await expect(page.getByLabel('내 연습 기록')).toHaveCount(0);
      const words = page
        .locator('.match-controls', { has: page.getByRole('heading', { name: '내 봉투' }) })
        .getByRole('button');
      await expect(words.first()).toBeVisible();
      if (page === host.page) {
        const theme = page.getByRole('combobox', { name: '화면 테마' });
        const label = words.first().locator('.match-token-label');
        for (const id of ['terminal', 'editor']) {
          await theme.selectOption(id);
          await expect(page.locator('html')).toHaveAttribute('data-theme', id);
          await expect
            .poll(() =>
              label.evaluate(
                (node) => getComputedStyle(node).color === getComputedStyle(document.body).color,
              ),
            )
            .toBe(true);
        }
        await theme.selectOption('default');
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'default');
      }
      // Each word lies whole on its slip: its text stays inside the slip it is drawn on.
      const cut = await words.evaluateAll((buttons) =>
        buttons
          .filter((button) => {
            const range = document.createRange();
            range.selectNodeContents(button);
            const text = range.getBoundingClientRect();
            const slip = button.getBoundingClientRect();
            return text.left < slip.left - 0.5 || text.right > slip.right + 0.5;
          })
          .map((button) => button.textContent),
      );
      expect(cut).toEqual([]);
      const word = (await words.first().innerText()).trim();
      chosen.push(word);
      await words.first().click();
    }
    const [hostWord = '', guestWord = ''] = chosen;
    expect(hostWord).not.toBe('');
    expect(guestWord).not.toBe('');

    // The round opens with a presenter; only that seat gets the hint entry.
    const entry = (page: Page) => page.getByLabel('힌트 단어');
    await expect
      .poll(async () => (await entry(host.page).count()) + (await entry(guest.page).count()), {
        timeout: 60_000,
      })
      .toBe(1);
    const presenter = (await entry(host.page).count()) ? host : guest;
    const viewer = presenter === host ? guest : host;
    const secret = presenter === host ? hostWord : guestWord;
    await expect(viewer.page.getByText('출제자가 힌트를 입력하고 있어요')).toBeVisible();

    // These words are in the similarity data. Choose one distinct from the two random secrets.
    const hint = ['나무', '바다', '하늘'].find((word) => !chosen.includes(word));
    if (!hint) throw new Error('no public hint distinct from the private words');
    const field = entry(presenter.page);
    await field.fill(hint);
    await field.press('Enter');
    await expect(presenter.page.getByLabel('공개 힌트')).toContainText(hint);
    await expect(viewer.page.getByLabel('공개 힌트')).toContainText(hint);
    await expect(viewer.page.getByText(secret, { exact: true })).toHaveCount(0);
  } finally {
    await closePlayers([host, guest]);
  }
});
