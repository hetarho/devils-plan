# Point Gomoku strategy contest: entrant guide

You write one strategy for Point Gomoku (engine id `link-auction`). It will play measured matches against the game's
built-in bots and against other entrants. The strongest strategies become the game's new computer player and the base
of later work.

## The game

Two seats, called by their colour 0 and 1. One shared 19×19 board, `cell = y * 19 + x`. Each seat starts with 10 coins.

**A round** has two phases, and each asks one decision of a seat:
- `TARGET`: the marker (`board.selector`, alternating every round) marks three empty points in a straight line
  (horizontal, vertical or diagonal, adjacent). Answer `{ line: [a, b, c] }` in index order: one of `legalLines(board.cells)`.
- `BID`: **both seats bid in secret and at the same time**: `{ bid: [x, y, z] }`, whole coins for `board.marks[0..2]`,
  each at least 1, in total at most your coins (`board.coins[seat]`). You are asked on a board that holds no bid; you
  never see the rival's bid of the current round (afterwards the stones on the board tell you who bid more).
- The higher bid takes the point. **An equal bid gives the point to the seat that did NOT mark.**
- All bid coins are spent. After the round a seat holds `10 + floor(unspent / 2)` (so at most 17).

**The end.** A run of **exactly five** stones of one colour (any of the four directions) wins; six or more in a row is
not five. If both seats make five in the same round, the one with more such runs wins, else the game is shared (0.5
each). If no three empty points in a line remain, the game is shared. The built-in expert against itself: 46 rounds a
game on average, 714 legal lines per mark, 134 legal bids per bid.

## What you write

One file: `botlab/games/link-auction/strategies/<your-name>.ts` (helpers, if any, as `<your-name>.<part>.ts` beside
it). Default-export a `GomokuStrategy`, or a function `(params: Record<string, string>) => GomokuStrategy` when you
want tunable parameters (`<name>?coin=40&k=2` in a player spec passes them). Start from `strategies/greedy.ts`.

```ts
decide(board: Board, context: { seat: number; budgetMs: number; random: () => number; memo: Record<string, unknown> }): Turn
```
- `board` is the public state from `core.ts`; `context.seat` is your colour and `board.turn === context.seat`.
  `board.phase` is `TARGET` (answer a line) or `BID` (answer a bid). `board.selector === context.seat` means you marked.
- An answer that is not legal is a **fault**: the arena plays a random legal turn for you and counts it against the entry.
- **Never keep changes to the board you are handed** (the helpers that try stones on it put it back); `clone(board)` first if unsure.
- Use only `context.random` for randomness and `context.memo` for anything you keep between your turns of one match
  (for example what the rival bid in earlier rounds, as far as the stones show it).
- **Time**: stay within `context.budgetMs` (100 ms in measured matches) on average, and never above 300 ms on one
  decision. The arena records mean and max per decision, and CPU time beside wall-clock time. The server computes
  bot decisions in line with every room, so a strategy that needs seconds is not usable.
- No network, no files, no child processes, no reading of anything outside `core.ts`, `expert.ts`, `eval.ts` and your
  own files. Do not edit any file you did not create.

## What you get

`core.ts`: the rules, checked identical to the real engine over 119,112 decisions: `legalLines(cells)`,
`legalBids(coins)`, `owners(selector, bids)`, `reveal(board, bids)` (settles a round from both bids),
`fives(cells, colour, through)`, `clone`, `utility`. Read the file: it is short and the comments state every rule.

`expert.ts`: the built-in bot at all five levels, ported exactly (1,736 bids and 868 lines of the expert equal to the
engine's): `shape(cells, cell, colour)` (what a stone there is worth: run length and open ends), `targetLine`,
`stakes`, `bidPlan`, `LEVELS`. It costs about 0.2 ms a decision here.

`eval.ts`: reading tools that are not in the engine: `potential`, `outcomes(board, colour)` (the value of each of the
eight splits of the three points), `rateBids(board, colour, rivalBids, coin)`, `shortlist`, `rateLines`.

Known weaknesses of the current bot (measured, 300 self-play games in the core):
- It reads nothing ahead: a line is rated point by point (`my shape + centre − rival shape`), a bid by the same shapes.
- From `hard` up **its bid has no randomness**: the same board and coins give the same bid, which `bidPlan` reproduces.
- It never looks at the rival's coins and never saves: it spends 9.7 of its 10.3 coins a round on average.
- It does not use the tie rule (as non-marker an equal bid is enough).
- `hard` and `expert` are equally strong (expert 51% over 60 games), `beginner` equals random play (51%).

## Measuring yourself

Run from the repository root. Other entrants share this machine, so **always pass `--workers 2`** and keep runs small.

```
node .claude/skills/botlab/scripts/arena.ts duel --game link-auction --a <you> --b core:expert --pairs 30 --workers 2
node .claude/skills/botlab/scripts/arena.ts duel --game link-auction --a <you> --b "core:expert?swing=2" --pairs 30 --workers 2
```
A pair is one opening played from both colours (the arena plays the first two rounds from a seeded book: a central
line and bids of 1 to 3). `--opening own` lets every strategy open for itself; measure both. A duel score over 60
games has a 95% interval of about ±13 points. `BOTLAB_DEBUG=1` prints the errors your `decide` throws.
**`core:expert` is predictable.** Beating it says little: also measure against `core:expert?swing=2` (its bid budget
strays ±2 coins at random) and report both. The ranking is decided by the league among entrants.

Reference points (book openings): `core:expert` against `engine:expert` scores 49.5% (1,200 games);
`strategies/greedy.ts` beats `engine:beginner` 100% and loses to `core:expert`.

## What to hand back

The file(s) you wrote; the idea in three or four sentences; the arena's tables as printed against `core:expert` and
`core:expert?swing=2` with `--opening book` and `--opening own`; mean and max ms per decision; what you tried that did
**not** work; what you would try next. Honest negative results are as valuable as a strong entry.
