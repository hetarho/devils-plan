# Wall Go strategy contest — entrant guide

You write one strategy for Wall Go. It will play measured matches against the game's built-in bots and against other
entrants. The strongest strategies become the game's new computer player and the base of later work.

## The game

Board: 7×7 cells, `cell = y * 7 + x` (x left→right 0..6, y top→bottom 0..6). Walls sit on edges between two cells.

**Two-player game ("duel").** Each seat starts with two round pawns on fixed cells (leader 8 and 40, follower 12 and
36) and places two square pawns, in the order leader, follower, follower, leader. No wall breaking.

**Three-player game.** First board: each seat places one square and one round pawn (order 0, 1, 2, 2, 1, 0; the
kind is the seat's choice each time). Every seat holds **one break**. When the first board ends, the seat ranked
**first is safe and sits out**. The other two play a duel board (as above, no breaks; the higher-ranked of the two
leads). The duel's winner also survives; its loser is the game's only loser. So on the first board **only first
place matters**: second and third both go to the duel (second merely leads it).

**A turn** (after all pawns are placed): move ONE of your pawns, then build ONE wall on an open edge of the cell it
moved to. Both are one decision.
- A square pawn moves 1 or 2 cells in a straight line. A round pawn moves 1 cell, or 1 cell and then 1 more after a
  left or right turn (an L of two cells; never 2 straight).
- A pawn cannot enter or pass through a cell holding any pawn, and cannot cross a wall — except that a seat still
  holding its break may cross exactly one wall on a path, which removes that wall and spends the break.
- The wall goes on any side of the destination cell that is inside the board and not already walled (the edge just
  broken counts as open again).
- A seat with no legal move is skipped.

**End of a board.** The board ends as soon as no two rivals share an area in which one of their pawns can still move
(areas are the cell groups cut off by walls), or when nobody can move. Each seat scores the cells of every area that
holds only its own pawns. Areas holding nobody, or pawns of several seats, score for no one. Rank: more cells, then
the larger single area, then the earlier first placement (`board.lead`, lower wins the tie). In a two-player game
equal cells and equal largest area is a draw; in a three-player game the tie goes to the lower `lead`.

## What you write

One file: `botlab/games/wall/strategies/<your-name>.ts` (helpers, if any, as `<your-name>.<part>.ts` beside it).
Default-export a `WallStrategy`, or a function `(params: Record<string, string>) => WallStrategy` when you want
tunable parameters (`<name>?depth=4&k=8` in a player spec passes them). Start from `strategies/greedy.ts`.

```ts
decide(board: Board, context: { seat: number; budgetMs: number; random: () => number; memo: Record<string, unknown> }): Turn
```
- `board` is the current board from `core.ts`; `board.turn === context.seat` is you. `board.phase` is `SETUP`
  (answer `{ place: cell, kind }`) or `MOVE` (answer `{ from, to, brk, wall }`, `brk` −1 when nothing is broken).
- `board.seats` is 2 on a duel board and 3 on the three-player first board. `board.duel` is true on duel boards.
  `board.trio` is true in a three-player game, also on its duel board (there a tie goes to the lower `lead`; in the
  two-player game a tie is a draw). `utility(board, seat)` in `core.ts` turns a finished board into a survival chance.
- Your answer must equal one of `legalTurns(board)`. Anything else is a **fault**: the arena plays a random legal
  turn for you and the fault is counted against the entry.
- **Never mutate the board you are handed**; `clone(board)` or `after(board, turn)` first.
- Use only `context.random` for randomness and `context.memo` for anything you keep between your turns of one match.
- **Time**: stay within `context.budgetMs` (100 ms in measured matches) on average, and never above 300 ms on one
  decision. The arena records mean and max per decision. A time-based search must watch `performance.now()`.
  The server computes bot moves in line with every room, so a strategy that needs seconds is not usable.
- No network, no files, no child processes, no reading of anything outside `core.ts`, `expert.ts` and your own
  files. Do not edit any file you did not create (`core.ts`, `expert.ts`, `lab.ts`, the kit under `.claude/skills/botlab/scripts/` are shared).

## What you get

`core.ts` — the rules, checked identical to the real engine over 112,752 turns:
`legalTurns(board)`, `legalMoves(board, seat)`, `openSides(board, cell, skip)`, `play(board, turn)` (in place;
handles turn order, skipped seats and the end: `board.phase === DONE`, then `board.result.order/points/biggest`),
`after(board, turn)`, `clone(board)`, `territory(board)` (sealed cells per seat, `contested`), `regions(board)` with
`REGION`/`regionSizes()`, `distances(board, sources)`, `influence(board)` (who reaches each cell first),
`duelBoard()`, `trioBoard()`, `render(board)`, and the lookup tables `NEIGHBOR`, `EDGE`, `EDGE_A`, `EDGE_B`.
Read the file: it is short and the comments state every rule.

`expert.ts` — the current strongest built-in bot, ported exactly: `outlook` (its board evaluation), `prospects`
(all turns ranked by a one-turn reading), `search` (its three-turn reading), `expertTurn`, `placements`, and its
weights `EXPERT`. You may call these, copy them, or ignore them. The expert costs about 16 ms a decision here.

Known weaknesses of the expert that an entrant can exploit:
- It reads only its 8 best turns by a one-turn reading (of about 43 legal turns), then 5 replies, then 4.
- Its evaluation counts cells by plain walking distance (one cell a step, pawns ignored), although a pawn covers up
  to two cells a turn and its kind limits how; it has no notion of how many walls an area still needs to be sealed,
  or of who wins that race.
- On the three-player first board it plays for its lead over the largest rival, not for the chance to be first.
- Its placement is a one-pawn greedy count.
- It is deterministic on move turns.

## Measuring yourself

Run from the repository root (`/home/deep/haeram/.gusta-worktrees/devils-plan-bffa2f08/botlab`). Other entrants share
this machine, so **always pass `--workers 2`** and keep runs small; timing-based entries lose strength when the
machine is crowded, which is the same for everyone.

```
node .claude/skills/botlab/scripts/arena.ts duel --game wall --a <you> --b engine:expert --pairs 30 --workers 2
node .claude/skills/botlab/scripts/arena.ts duel --game wall --a <you> --b engine:hard   --pairs 15 --workers 2
node .claude/skills/botlab/scripts/arena.ts trio --game wall --focus <you> --field engine:expert --rounds 20 --workers 2
```
A pair is one opening played from both sides (the arena places the pawns from a seeded book, so both entrants meet
the same openings). `--opening own` lets every strategy place its own pawns instead; measure both, the final
ranking uses both. A duel score with 60 games has a 95% interval of about ±12 points, so do not read small
differences. In `trio`, an even player survives 66.7% and is first on the first board 33.3%.
`BOTLAB_DEBUG=1` prints the errors your `decide` throws.

Reference points (book openings): the ported expert against the engine's expert scores exactly 50%; the `greedy`
template beats `engine:normal` about 90%.

## What to hand back

When done, reply with: the file(s) you wrote; the idea in three or four sentences; your measured results (the
arena's tables, as printed) against `engine:expert` in duels with `--opening book` and `--opening own` and in the
three-player table; mean and max ms per decision; what you tried that did **not** work; and what you would try next.
Honest negative results are as valuable as a strong entry. Do not claim strength you did not measure.
