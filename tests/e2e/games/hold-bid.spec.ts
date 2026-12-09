import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

const table = (page: Page) => page.getByRole('region', { name: '버티는 손 테이블' });

async function hold(page: Page) {
  const button = table(page).getByRole('button', { name: '누르고 있기' });
  await expect(button).toBeEnabled();
  const box = await button.boundingBox();
  if (!box) throw new Error('The hold button is outside the table');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

test('both seats see the winner after the last hand lets go, having passed inside the count', async ({
  browser,
}) => {
  const { host, guest } = await startRoomGame(browser, '버티는 손', {
    label: '버티는손',
    bundle: 'legend',
  });
  try {
    await Promise.all([hold(host.page), hold(guest.page)]);

    await expect(table(host.page).getByText(/^카운트 \d초$/)).toBeVisible();
    await host.page.mouse.up();

    // The remaining hand is not decided at the count boundary: the bid runs until it lets go.
    const winner = `${guest.name} 승리`;
    await expect(table(guest.page).locator('[data-hold-bid-phase="bid"]')).toBeVisible();
    // The result line is a live region that is always there: it stays empty while the bid runs.
    await expect(table(guest.page).getByRole('status')).toHaveText('');
    await guest.page.mouse.up();
    await expect(table(guest.page).getByRole('status')).toHaveText(winner);
    await expect(table(host.page).getByRole('status')).toHaveText(winner);
  } finally {
    await closePlayers([host, guest]);
  }
});
