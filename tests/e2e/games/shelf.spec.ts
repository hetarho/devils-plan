import { test } from '@playwright/test';

// GAMES-15 (ARCH-4): Heavy 13. The web screen is not ported yet (T168 is still todo and the match shows
// "이 게임 화면은 이어지는 작업에서 옮겨 와요"), so the scenario is held with its steps until T168 lands.

test.fixme('two players commit rocks and chips, a stand reaching thirteen costs penalties, two sets of seven end the match', async ({
  browser,
}) => {
  // 1. Two players and a room; the host starts 무거운 13. Both see three empty stands and only their own rocks.
  // 2. Each commits a rock with a colour chip; the wild chip may choose any stand.
  // 3. At a stand sum of thirteen or more the old rocks are removed and counted as penalties, the new rock stays.
  // 4. Play two sets of seven without clearing the stands; the least penalty ranks first, the earlier penalty
  //    breaks a tie, and both sessions show the same results.
  void browser;
});
