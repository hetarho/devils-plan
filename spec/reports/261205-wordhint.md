# REPORT 261205-wordhint
> mode:autopilot | host:local | from:2026-12-05T08:28:59Z | to:2026-12-05T08:47:30Z | push:-

## done

- GAMES r22 and T047 rebalance broadcast-score calibration and improve the computer's clue choice.
- Rebuilt the score table for 500 envelope words and 165,038 hints. All four of the reported premature trigger words fell below 95%.

| Answer | First reported clue | Second reported clue |
| --- | --- | --- |
| 여치 | 관고 80% | 여상 79.5% |
| 빙하 | 염분 79.5% | 바지선 84% |
| 매미 | 숨 76.5% | 취객 77.5% |
| 햄버거 | 찐빵 83% | 스키야키 83% |

## decided

- Fit the ordinary scores per clue, emphasize the low-score examples, and require corroboration for contextual clues to reach 95%.
- Give computer presenters a shortlist of familiar words. Later clues can narrow the answers consistent with the clues already shown. Reviewed links cover 12 answers with too few familiar decisive clues for all three stages.

## parked

- -

## checks

- `npm test` passed all 260 tests, and GUSTA spec lint passed.
- Held-out answer groups gave 3/33 premature transitions, 16/21 high clues reaching the threshold, 7.26 percentage points of ordinary error, and 1.90 percentage points of error below 60%. The previous run on the same inputs gave 11/33, 20/21, 8.74 and 2.60, respectively. [Calibration evidence](../../games/matches/word-data/README.md)
- Checked the score range, all 500 identities, closest-clue ordering, and 4,500 live bot hint stages across three difficulties. Each stage reached guessing after its planned number of hints, with no duplicate or forced hints.
- Desktop and mobile Chrome completed the four reported bot turns. A desktop host issued 테슬라 to a mobile guest, then the game accepted the guest's guess after 곤충.

## next

- -
