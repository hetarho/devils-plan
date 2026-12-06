# REPORT 261206-gamecal
> mode:autopilot | host:ihaelam-ui-MacBookPro.local | from:2026-12-06T09:18:00Z | to:- | push:-

## done
- task T086: shared calibration harness for registry matches (`games/calibration/harness.mjs`) and this report's inventory (GAMES-20).
- Every rate in this report is a simulated estimate against a scripted reference player, never a measured human rate. A human check is still needed: no human comparison has been made.
- Harness (`node games/calibration/simulate.mjs <game> [--matches N] [--seed S] [--levels …] [--seats N] [--variant V]`)
  - A registry adapter names its match in `games/matches/registry.mjs` and a reference factory `createReference(id, seed, options)` returning `{ plan(view, now) }`. A reference sees only `rules.view(game, id, now)` of its own seat and acts through `rules.act`; a rejected move stops the run with its reason.
  - Seats: one bot seat (`bot: true`, `botDifficulty: <level>`) and reference seats `r1…` (`bot: false`). The bot sits at index `match % seats`. Created with `{ players, seed, difficulty: "normal", botDifficulty: level, now: 0, ...adapter.settings }` and `matchVariant` from `--variant`.
  - Clock: a fake clock moves to the earliest of the references' planned times, any seat view's `dueAt` and `now + tick` (500 ms by default), and the match's own `advance` runs there. A step cap stops a match that never finishes.
  - Measure `rank` (default): the bot's relative rank from `game.result.scores`, (seats it beats + half the seats it ties) / (N − 1), target 50%, interval mean ± 1.96 × sd / √n. Tables above two seats also print the bot's share of first places (ties split) against 1/N. Measure `survival`: the bot's survival against the table's symmetric survival share, Wilson interval.
  - Seeds: tuning on `--seed 1` with at most 100 matches; verification on `--seed 2` with 400 matches at `normal` and `--matches 100` for the other levels.
  - The representative adapters `wall`, `gomoku` and `roulette` keep their own loop and output.

## decided
- -

## parked
- -

## checks
- Inventory (GAMES-20): every catalogue game in `public/catalog.js`, its engine module, calibration seats, measure, target and owner task or exclusion reason. Each owner task adds its game section below and fills its row.
  | game | engine | seats | measure | target | owner |
  |---|---|---|---|---|---|
  | 양자택일 `branch-choice` (+ Garden, cube stage, votes) | `games/matches/economy-either.mjs`, `games/garden.mjs` | 4, or the smallest table `create` accepts | rank | 50% | T092 |
  | 큐브 세기 `cube-count` | `games/engine.mjs` + `games/bots.mjs`, room flow in `server.mjs` | 4 | rank by solve order | 50% | T087 |
  | 네모 세기 `rect-sum` individual and exile | `games/matches/arena.mjs` | 4 | rank; exile survival | 50%; exile table survival share | T088 (team mode not calibrated) |
  | 기억 포커 `memory-hands` | `games/matches/private-cards.mjs` | 4 | rank | 50% | T093 |
  | 무거운 13 `shelf` | `games/heavy-table.mjs`, dedicated adapter | 4 | rank or survival | 50% or table survival share | T096 |
  | 생활동 비밀금고 `vault` | `games/matches/workbench-pieces.mjs` | – | – | none | excluded: computers act only when every seat is a computer, and all seats share the outcome |
  | 미스터리 거래소 `market` | `games/matches/economy-market.mjs` | 4 | rank | 50% | T091 |
  | 러시안 룰렛 `circuit` | `games/roulette.mjs` | 6 | survival | 66.7% | T079, kept: [botcal](261206-botcal.md) `normal` 68.0% (+1.3) |
  | 피스 퍼즐 `piece-fit` | `games/matches/workbench-pieces.mjs` | 4 | rank by finish | 50% | T097 |
  | 달라진 그림 찾기 `spot-diff` | `games/matches/arena.mjs` | 4 | rank | 50% | T088 |
  | 비밀 코드 `secret-code` | `games/matches/private-cards.mjs` | 4 | rank by finish | 50% | T093 |
  | 보석 암시장 `gem-exchange` | `games/matches/economy-gems.mjs` | 4 | rank | 50% | T090 |
  | 울타리 치기 `loop-fence` | `games/matches/workbench-fence.mjs` | 4 | rank by finish | 50% | T098 |
  | 돼지 저금통 `coin-trace` | `games/matches/private-info.mjs` | 4 | rank | 50% | T094 |
  | 신의 시험 `magic` | `games/matches/workbench-pieces.mjs` | 1 | – | none | excluded: one participant |
  | 경매 빙고 `auction-mosaic` | `games/matches/economy-auction.mjs` | 4 | rank | 50% | T091 |
  | 대칭 퍼즐 `symmetric` | `games/matches/workbench-symmetry.mjs` | 3 | rank by finish | 50% | T097 |
  | 벽바둑 2 `boundary` | `games/wall-board.mjs` | 2 | win rate | 50% | T077, kept: [botcal](261206-botcal.md) `normal` 50.4% (45.5–55.2%) |
  | 히든 워드 `word-compass` | `games/matches/hidden-word.mjs` | 4 | rank | 50% | T094 |
  | 만국기 `flag-memory` | `games/engine.mjs` + `games/bots.mjs`, room flow in `server.mjs` | 3 | rank by score | 50% | T087 |
  | 수식의 탑 `equation-tower` | `games/matches/workbench-tower.mjs` | 3 | rank | 50% | T098 |
  | 포인트 오목 `link-auction` | `games/gomoku.mjs` | 2 | win rate | 50% | T078, kept: [botcal](261206-botcal.md) `normal` 51.9% (47.0–56.7%) |
  | HIT, STAY `draw-limit` | `games/matches/economy-hit.mjs` | 4 | rank | 50% | T090 |
  | 그라데이션 `gradation` | `games/matches/private-duels.mjs` | 3 | rank | 50% | T095 |
  | 카드 장기 `card-program` | `games/matches/arena.mjs` | 2 | win rate | 50% | T089 |
  | 컬러 링크 `color-path` | `games/matches/arena.mjs` | 2 | win rate | 50% | T089 |
  | 수식 신호등 `equation-code` | `games/matches/private-duels.mjs` | 2 | win rate | 50% | T095 |
  - Rectangle Count team mode and Either Or's nested Rectangle Count duel and Poker stages are measured through T088, T093 and T092; T098 closes the inventory.
  - Tolerance (GAMES-20) outside the representative games: `normal` within 5 points of its target, and each level at least as strong as the level below it.
- Harness demo (T086), not a calibration result: `node games/calibration/simulate.mjs demo --matches 10 --seed 1` runs HIT, STAY at four seats against a demo reference that plays the first control its view offers. Two runs printed identical output; the reference always hits, so the bot finishes first in every match.

## next
- T087–T098: one adapter, reference player and game section per engine module, filling the inventory rows above.
- Human check (GAMES-20): until human play is available, every rate here stays a simulated estimate.
