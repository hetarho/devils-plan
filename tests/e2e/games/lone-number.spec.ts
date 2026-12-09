import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

async function putOut(page: Page, left: number, right: number) {
  await page.getByRole('button', { name: `${String(left)} 카드`, exact: true }).click();
  await page.getByRole('button', { name: `${String(right)} 카드`, exact: true }).click();
}

test('two players and a bot put out pairs and reveal their kept cards together', async ({
  browser,
}) => {
  const { host, guest } = await startRoomGame(browser, '외로운 숫자', {
    label: '외로운',
    bundle: 'legend',
    bots: 1,
  });
  try {
    const table = (page: Page) => page.getByRole('region', { name: '외로운 숫자 테이블' });
    const hostAt = (page: Page) =>
      table(page).getByRole('region', { name: host.name, exact: true });
    await expect(table(guest.page).getByRole('region')).toHaveCount(3);

    await putOut(host.page, 1, 2);
    await expect(hostAt(guest.page).getByRole('img', { name: '왼쪽 슬롯 · 뒷면' })).toBeVisible();
    await putOut(guest.page, 3, 4);
    await expect(
      hostAt(guest.page).getByRole('img', { name: '왼쪽 슬롯 · 1', exact: true }),
    ).toBeVisible();

    await host.page.getByRole('button', { name: '1 남기기' }).click();
    await expect(
      hostAt(guest.page).getByRole('img', { name: '왼쪽 슬롯 · 1', exact: true }),
    ).toBeVisible();
    await guest.page.getByRole('button', { name: '3 남기기' }).click();

    await expect(hostAt(host.page).getByRole('img', { name: '왼쪽 슬롯 · 1 남김' })).toBeVisible();
    await expect(hostAt(guest.page).getByRole('img', { name: '왼쪽 슬롯 · 1 남김' })).toBeVisible();
    await expect(table(guest.page).locator('.lone-number-used .lone-number-value')).toHaveCount(3);
  } finally {
    await closePlayers([host, guest]);
  }
});
