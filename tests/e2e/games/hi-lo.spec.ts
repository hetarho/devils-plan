import { expect, test, type Page } from '@playwright/test';
import { closePlayers, startRoomGame } from '../players.ts';

// GAMES-26 and ARCH-4: two real seats check through both betting rounds, form equations from their
// own card controls and see both equations at the same public reveal.
async function takeTurn(pages: readonly Page[]) {
  const choices = pages.flatMap((page) =>
    ['체크', '곱하기 버리기'].map((name) => ({
      button: page.getByRole('button', { name, exact: true }),
      isBetting: name === '체크',
    })),
  );
  let active: (typeof choices)[number] | undefined;
  await expect
    .poll(async () => {
      for (const choice of choices) {
        if (await choice.button.isVisible()) {
          active = choice;
          return true;
        }
      }
      return false;
    })
    .toBe(true);
  if (!active) throw new Error('No seat has a turn button');
  const previous = await active.button.elementHandle();
  await active.button.click();
  await previous.waitForElementState('hidden');
  return active.isBetting;
}

async function submitEquation(page: Page, marker: '하이' | '로우') {
  const builder = page.getByRole('region', { name: '수식 만들기' });
  await builder.getByRole('button', { name: marker, exact: true }).click();
  const hand = builder.getByRole('group', { name: '내 카드' });
  const cards = await hand.getByRole('button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const face = button.querySelector<HTMLElement>('[data-kind]');
      return {
        key: button.getAttribute('data-match-key'),
        kind: face?.dataset.kind,
        value: face?.dataset.value,
      };
    }),
  );
  const roots = cards.filter((card) => card.kind === 'root');
  const numbers = cards.filter((card) => card.kind === 'number');
  const operators = cards.filter((card) => card.kind !== 'root' && card.kind !== 'number');
  const denominator = numbers.findIndex((card) => card.value !== '0');
  expect(denominator).toBeGreaterThanOrEqual(0);
  const operands = [...numbers.filter((_, index) => index !== denominator), numbers[denominator]];
  // End in division with a nonzero denominator. Put any roots directly before distinct numbers.
  const signs = [
    ...operators.filter((card) => card.kind !== 'divide'),
    operators.find((card) => card.kind === 'divide'),
  ];
  for (const [index, operand] of operands.entries()) {
    for (const card of [index > 0 ? signs[index - 1] : undefined, roots[index], operand]) {
      if (card) await hand.locator('[data-match-key="' + card.key + '"]').click();
    }
  }
  await builder.getByRole('button', { name: '식 제출' }).click();
}

test('하나와 스물 reveals both seats’ equations after two betting rounds', async ({ browser }) => {
  const { host, guest } = await startRoomGame(browser, '하나와 스물', {
    label: '하나와 스물',
    bundle: 'legend',
  });
  const pages = [host.page, guest.page];
  try {
    let checks = 0;
    // Four checks for two betting rounds, and at most four dealt multiply cards to discard.
    for (let actions = 0; actions < 8 && checks < 4; actions += 1) {
      if (await takeTurn(pages)) checks += 1;
    }
    expect(checks).toBe(4);
    await submitEquation(host.page, '하이');
    await submitEquation(guest.page, '로우');
    await Promise.all(
      pages.map(async (page) => {
        await expect(page.getByRole('heading', { name: '공개', exact: true })).toBeVisible();
        const table = page.locator('[data-match-style="hi-lo"]');
        await expect(table.locator('.hi-lo-award').filter({ hasText: /^하이/ })).toBeVisible();
        await expect(table.locator('.hi-lo-award').filter({ hasText: /^로우/ })).toBeVisible();
        await expect(table.locator('.hi-lo-equation')).toHaveCount(2);
      }),
    );
  } finally {
    await closePlayers([host, guest]);
  }
});
