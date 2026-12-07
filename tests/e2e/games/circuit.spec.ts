import { test } from '@playwright/test';

// GAMES-9 (ARCH-4): Russian Roulette. The web screen is not ported yet (T169 is still todo), so the scenario
// is held with its steps until T169 lands.

test.fixme('only the current seat spends credits, public actions reach both, private ones stay with their owner', async ({
  browser,
}) => {
  // 1. Two players and one bot; the host starts 러시안 룰렛. Each seat starts with 16 private credits.
  // 2. A seat that is not on turn cannot act; the seat on turn inspects two positions publicly and the
  //    shared history shows the actor and result to both sessions.
  // 3. The seat on turn inspects privately: the other session's history records a private action without
  //    the result, and only the owner sees the detail and its remaining credits.
  // 4. Play until half of the seats, rounded up, are exhausted; both sessions show the series results.
  void browser;
});
