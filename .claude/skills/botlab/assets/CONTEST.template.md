# <Game> strategy contest: entrant guide

<!-- Template. Fill every <…>, delete what the game does not have, and keep it under about 120 lines: an entrant
     reads this in full before writing a line. Save it as botlab/games/<game>/CONTEST.md. Written in English because
     entrants read it beside English code comments. -->

You write one strategy for <Game>. It will play measured matches against the game's built-in bots and against other
entrants. The strongest strategies become the game's new computer player and the base of later work.

## The game

<The rules exactly as the fast core implements them, in the core's own vocabulary (cell numbering, phases, what one
decision is). State every rule that decides who wins: the end condition, scoring, tie-breaks. For games with several
seat counts or stages, say what really matters at each one ("on the first board only first place matters").>

## What you write

One file: `botlab/games/<game>/strategies/<your-name>.ts` (helpers, if any, as `<your-name>.<part>.ts` beside it).
Default-export a strategy, or a function `(params: Record<string, string>) => strategy` when you want tunable
parameters (`<name>?depth=4&k=8` in a player spec passes them). Start from `strategies/<template>.ts`.

```ts
decide(state: <State>, context: { seat: number; budgetMs: number; random: () => number; memo: Record<string, unknown> }): <Turn>
```
- `<what the state is, which seat is "you", which phases ask for which answer shape>`
- Your answer must equal one of `<legalTurns(state)>`. Anything else is a **fault**: the arena plays a random legal
  turn for you and the fault is counted against the entry.
- **Never mutate the state you are handed**; `<clone / after>` first.
- Use only `context.random` for randomness and `context.memo` for anything you keep between your turns of one match.
- **Time**: stay within `context.budgetMs` (<100> ms in measured matches) on average, and never above <300> ms on one
  decision. The arena records mean and max per decision, and CPU time beside wall-clock time. <Why the limit exists
  in the product: e.g. the server computes bot moves in line with every room.>
- No network, no files, no child processes, no reading of anything outside `<core.ts>`, `<the ported bot>` and your
  own files. Do not edit any file you did not create.
- Import no `node:` module and never touch `process`: the winning strategies are loaded into a browser page for
  the demo. Measure time with `performance.now()`.
- <Only when the product engine must replay identically (see PROFILE.md): also accept a work budget, e.g.
  `?work=30000` = stop after that many evaluated positions instead of after `budgetMs`, keep nothing between turns
  in that mode, and report your strength in both forms. Delete this bullet otherwise.>

## What you get

`<core.ts>`: the rules, checked identical to the real engine over <N> turns: `<the functions an entrant will call,
one line each>`. Read the file: it is short and the comments state every rule.

`<expert.ts>`: the current strongest built-in bot, ported exactly: `<its evaluation, its candidate ranking, its
search, its weights>`. You may call these, copy them, or ignore them. It costs about <N> ms a decision here.

Known weaknesses of the current bot that an entrant can exploit:
- <measured facts, not guesses: how many of the legal turns it ever considers, what its evaluation cannot see,
  where its objective differs from the game's real objective, whether it is deterministic>

## Measuring yourself

Run from the repository root (`<absolute path>`). Other entrants share this machine, so **always pass
`--workers 2`** and keep runs small.

```
node .claude/skills/botlab/scripts/arena.ts duel  --game <game> --a <you> --b <baseline> --pairs 30 --workers 2
node .claude/skills/botlab/scripts/arena.ts table --game <game> --players <you>,<baseline>,<baseline> --rounds 20 --workers 2
node .claude/skills/botlab/scripts/arena.ts duel  --game <game> --a <you> --b <noisy baseline spec> --pairs 30 --workers 2
```
A pair is one opening played from both sides (the arena plays a seeded book opening, so both entrants meet the same
openings). `--opening own` lets every strategy open for itself; measure both, the final ranking uses both. A duel
score over 60 games has a 95% interval of about ±12 points, so do not read small differences.
The baseline is deterministic: the third command plays it with some turns swapped for its second choice, which shows
how much of a result comes from predicting its replies (delete that command when the lab has no such player). The organizer ranks entries by a league among the entrants.
`BOTLAB_DEBUG=1` prints the errors your `decide` throws.

Reference points (book openings): <the sanity numbers: the ported bot against the engine's own scores 50%; the
template beats <level> about <N>%>.

## What to hand back

When done, reply with: the file(s) you wrote; the idea in three or four sentences; your measured results (the
arena's tables, as printed) against `<baseline>` with `--opening book` and `--opening own`<, and at the multi-seat
table>; mean and max ms per decision; what you tried that did **not** work; and what you would try next. Every reported table must
come from the file as you leave it; mark any number from an earlier version as such.
Honest negative results are as valuable as a strong entry. Do not claim strength you did not measure.
