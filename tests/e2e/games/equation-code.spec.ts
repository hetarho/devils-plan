import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-16 (ARCH-4): Equation Signals. Each seat seals its own seven-cell equation (step 3); a seal is private. A guess then
// comes back as colour signals both seats can read, and the sealed answers stay hidden until the game ends.

test('seals stay private, a guess returns colour signals to both seats', async ({ browser }) => {
  test.setTimeout(150_000);
  const { host, guest } = await startRoomGame(browser, '수식 신호등', { label: '수식' });
  try {
    const pages: Page[] = [host.page, guest.page];
    for (const page of pages) {
      await expect(page.getByText('7칸짜리 참인 수식을 만들어 봉인하세요')).toBeVisible();
    }

    // A wrong shape is refused; a true seven-cell equation is sealed. Each seat keeps its own copy only.
    await host.page.getByLabel('봉인할 수식').fill('12345');
    await host.page.getByRole('button', { name: '입력한 수식 봉인', exact: true }).click();
    await expect(host.page.getByText('내 봉인 수식')).toHaveCount(0);

    await host.page.getByLabel('봉인할 수식').fill('99-9=90');
    await host.page.getByRole('button', { name: '입력한 수식 봉인', exact: true }).click();
    await expect(host.page.getByText('내 봉인 수식')).toBeVisible();
    await expect(guest.page.getByText('내 봉인 수식')).toHaveCount(0);
    await expect(guest.page.getByText('봉인 완료')).toBeVisible();

    await guest.page.getByLabel('봉인할 수식').fill('12+3=15');
    await guest.page.getByRole('button', { name: '입력한 수식 봉인', exact: true }).click();

    // Signals phase: no screen carries the other seat's answer board.
    for (const page of pages) {
      await expect(page.getByText(/번째 제시 · 색 신호를 읽고 상대 수식에 도전하세요/)).toBeVisible(
        {
          timeout: 15_000,
        },
      );
    }
    await expect(host.page.locator(`[aria-label="${guest.name}의 정답 수식"]`)).toHaveCount(0);
    await expect(guest.page.locator(`[aria-label="${host.name}의 정답 수식"]`)).toHaveCount(0);

    // Both guess; the colour signals for each guess show on both screens.
    await host.page.getByLabel('상대 수식 추측').fill('1234567');
    await host.page.getByRole('button', { name: '입력한 추측 뒤집어 놓기' }).click();
    await guest.page.getByLabel('상대 수식 추측').fill('7654321');
    await guest.page.getByRole('button', { name: '입력한 추측 뒤집어 놓기' }).click();
    for (const page of pages) {
      await expect(page.locator(`[aria-label="${host.name}의 제시 수식과 색 신호"]`)).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        page.locator(`[aria-label="${guest.name}의 제시 수식과 색 신호"]`),
      ).toBeVisible();
    }
  } finally {
    await closePlayers([host, guest]);
  }
});
