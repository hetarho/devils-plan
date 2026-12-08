import { expect, test } from '@playwright/test';
import { addBot, enter, openCasualRoom, roomTitle, startGame } from './players.ts';

// Theme selection is local presentation. Changing it while seated must keep the live game mounted.
test('workspace themes keep the current game and persist the presentation', async ({ page }) => {
  await page.goto('/');
  const theme = page.getByRole('combobox', { name: '화면 테마' });
  const sound = page.locator('.sound-toggle');
  await expect(theme).toHaveValue('default');
  await expect(sound).toBeEnabled();

  await theme.selectOption('terminal');
  await expect(page).toHaveTitle('terminal');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(page.getByRole('button', { name: '방 목록으로' })).toHaveCSS(
    'color',
    'rgb(196, 242, 154)',
  );
  await expect(sound).toBeDisabled();
  await page.reload();
  await expect(theme).toHaveValue('terminal');

  await enter(page, '테마참가자');
  await openCasualRoom(page, roomTitle('테마'));
  await addBot(page);
  await startGame(page, '달라진 그림 찾기');

  const stage = page.locator('#game');
  await expect(stage.locator('.board-stage')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  // The picture is the question, so it stays in every theme (DESIGN-14). A mark on the board node shows
  // that a theme change keeps the same board mounted in the same phase.
  const board = stage.locator('.spot-board');
  const picture = board.locator('.spot-canvas');
  const ready = stage.getByRole('button', { name: '다 외웠어요' });
  const mounted = () =>
    board.evaluate((node) => (node as { themeMark?: boolean }).themeMark === true);
  await expect(ready).toBeEnabled();
  await expect(board).toHaveAttribute('data-phase', 'observe');
  await expect(picture).toBeVisible();
  await board.evaluate((node) => {
    (node as { themeMark?: boolean }).themeMark = true;
  });
  await theme.selectOption('editor');
  await expect(page).toHaveTitle('workspace.ts');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(24, 27, 34)');
  await expect(picture).toBeVisible();
  await expect(ready).toBeEnabled();
  await theme.selectOption('default');
  await expect(page).toHaveTitle('두뇌게임');
  await expect(picture).toBeVisible();
  await expect(sound).toBeEnabled();
  await expect(ready).toBeEnabled();
  await expect(board).toHaveAttribute('data-phase', 'observe');
  expect(await mounted()).toBe(true);
});
