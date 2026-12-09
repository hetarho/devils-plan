# Point Gomoku (`link-auction`) bot lab: results

One run of the `botlab` skill on its second game, 2026-12-09, about 40 minutes of wall-clock on a shared 12-core
machine (load 8 to 15 throughout; another session ran Wall Go matches in the same worktree). No model was called:
stages 4 and 5 stop at the card, the prompts and one rendered question. Money spent: $0.

Every command below runs from the repository root. `A` is `node .claude/skills/botlab/scripts/arena.ts`, `K` is
`.claude/skills/botlab/scripts`, `R` is `botlab/games/link-auction/results`. All runs used `--workers 3`,
`--budget 100` (the default) and, unless said, `--opening book`. No strategy here is time-limited (each does a fixed
amount of work), so the load changes the wall-clock columns and not the scores.

## Conclusions first

1. **Bot.** Three entrants of different families all beat the built-in expert. The champion is `mixer` (a mixed
   strategy from an approximate solution of each round's auction): 89.8% (85.8 to 93.7) against the ported expert and
   91.5% (87.9 to 95.1) against the runner-up on fresh seeds, 94.0% against the engine's own expert, no fault, 9 ms a
   decision. A second-round variant, `mixer?coin=250`, beats `mixer` 61.0% (55.0 to 67.0) on fresh seeds and is the
   recommended default; `strategies/champion.ts` still names `mixer` so that the tables below stay reproducible.
2. **A win over the baseline is partly a prediction of the baseline.** The two entrants that model the expert's bid
   (`exploit` exactly, `sampler` roughly) score 100% against it; the champion, which models nobody, scores 89.8% and 93.0% (200 games each).
   Among themselves the order is the reverse: `exploit` scores 10 to 15% against rivals whose bid it gets wrong.
3. **Every bot here loses to a rival that has read its code.** `spy?of=X` (runs X's code on the same public board,
   then answers) beats the expert, `exploit` and `sampler` 40 games to 0 and the champion 35 to 5. The champion draws
   its bid, but from too few bids (its most likely bid has 53% on average). This is the open weakness.
4. **Decision AI: nothing to choose between.** No option set has headroom once the yardstick is sound. With the
   cheap yardstick three sets showed headroom (+7.6, +7.3 and +4.5 points); all three vanished with a stronger yardstick, and a
   chooser that picks by that cheap yardstick lost 85% of its games to the champion. No hand rule and no learned rule
   beat the best fixed option in any table. Stage 4 would have nothing to ask a model about.
5. **Product findings about the built-in bots** (not changed here): expert against expert always bids the same, so
   the seat that did not mark takes all three points in 100.0% of rounds (8,776 rounds); `beginner` plays like random
   (51%); `hard` is close to `expert` (expert 55.6%, 51.2 to 60.0, 400 games).

## Files

| File | What |
|---|---|
| `core.ts` | The rules on flat arrays. The first of a round's two bids is sealed inside the module until the second arrives |
| `engine.ts` | Engine state ↔ core board, core turn → engine action, `advance` for the engine's own bots |
| `core.check.ts`, `expert.check.ts` | Differential check of the rules; decision-by-decision check of the ported bot |
| `expert.ts` | The engine's bot at all five levels, ported exactly (`core:<level>`), plus `spend` (budget scale) for styles |
| `eval.ts` | Reading tools for strategies: `potential`, `outcomes` (the 8 splits of 3 points), `rateBids`, `rateLines` |
| `card.ts`, `model.ts` | Features, card texts, playout policy, prompts (`keep`, `blind`, `stance`, `read`) |
| `lab.ts` | The referee (real engine), the roster, option sets and hand rules |
| `render.ts` | Prints one rendered model question without a key (the kit has no preview) |
| `strategies/` | `greedy` (template), `exploit`, `sampler`, `mixer`, `champion` (= `mixer`), `spy` (measuring tool) |
| `CONTEST.md` | The entrant guide |

## Stage 1: gates

| # | Gate | Result | Command |
|---|---|---|---|
| 1 | Core equals engine | 1,000 random games + 1 crafted, 39,704 rounds, 119,112 decisions and 317,632 bid probes identical; endings five 987, tie 13, blocked 1 (crafted) | `node botlab/games/link-auction/core.check.ts 1000` |
| 2 | Ported bot equals engine bot | every decision equal, with a copy of the engine's random state: expert 868 lines + 1,736 bids, hard 775 + 1,547, normal 178 + 353, easy 168 + 333, beginner 189 + 380 | `node botlab/games/link-auction/expert.check.ts 40` |
| 3 | `core:expert` against `engine:expert` | own: 45.0% (40.0 to 50.0), 400 games; own, fresh seeds: 49.5% (46.7 to 52.3), 1,200 games; book: 53.6% (49.3 to 57.9), 400 games. Pooled 49.3% over 2,000 games. The bot is not deterministic (its line has a random weight from the engine's own generator), so pairs are not exactly 1:1 | `$A duel --game link-auction --a core:expert --b engine:expert --pairs 200 --opening own` (and `--pairs 600 --seed 1001`, and `--opening book`) |
| 4 | Level order | expert 84.7% > hard 80.8% > normal 61.8% > easy 52.5% > beginner 10.2% ≈ random 10.0% (league, 60 games a pairing, ±13). Adjacent pairs: expert-hard 51% (then 55.6%, 51.2 to 60.0, over 400 games), hard-normal 74%, normal-easy 73%, easy-beginner 100%, beginner-random 51% (not different) | `$A league --game link-auction --players engine:expert,engine:hard,engine:normal,engine:easy,engine:beginner,random --pairs 30`; `$A duel --game link-auction --a engine:expert --b engine:hard --pairs 200 --seed 25001` |
| 5 | Games differ | book: 400 of 400 distinct; own: 371 of 400 and 997 of 1,200 (the expert is nearly deterministic, so `own` repeats games) | from gate 3 |
| 6 | Template beats a weak bot | `greedy` against `engine:beginner` 100% (60 games), `engine:easy` 50.0% (37.6 to 62.4), `engine:normal` 25.8% (14.9 to 36.7), `core:expert` 0% (10 games; the first version 0 of 60); 0 faults | `$A duel --game link-auction --a greedy --b engine:beginner --pairs 30 --seed 23001` (and `engine:easy`, `engine:normal`) |

Facts about the game measured on the way (300 expert self-play games in the core): 46 rounds a game, 714 legal lines
per mark, 134 legal bids per bid, the expert spends 9.7 of its 10.3 coins a round.

## Stage 2: the contest (bot layer)

Three entrants, written by the organizer (no subagents in this run), plus the baseline. All share one evaluation
(`eval.ts`: the sum of the built-in `shape` over all empty points, mine minus the rival's, after each of the eight
ways the three points can be split) and differ in how they bid:

| Entry | Family | Idea |
|---|---|---|
| `exploit` | opponent model | computes the expert's bid exactly (it has no randomness) and plays the cheapest bid that takes the best split against it |
| `sampler` | Monte Carlo over the secret bid | draws 24 plausible rival bids (the expert's plan with its budget scaled and swung, all-in bids, random bids) and plays the bid with the best mean payoff |
| `mixer` | game theory | treats the round as a zero-sum matrix game over a reduced bid grid, runs 60 rounds of regret matching, and draws its bid from the mix; marks the line with the best game value among 3 |

Eligibility (5 pairs against `core:expert`): all three 10 wins of 10, 0 faults, mean 6 to 10 ms, max under 100 ms.

League, book openings (`$A league --game link-auction --players "exploit,sampler,mixer,core:expert,core:expert?swing=2" --pairs 20 --out $R/10-league-book.jsonl`):

| # | player              | rating | score | 1   | 2   | 3   | 4    | 5    |
|---|---------------------|--------|-------|-----|-----|-----|------|------|
| 1 | mixer               | 465    | 90.3% | —   | 89% | 90% | 88%  | 95%  |
| 2 | sampler             | 288    | 74.1% | 11% | —   | 85% | 100% | 100% |
| 3 | exploit             | 108    | 56.3% | 10% | 15% | —   | 100% | 100% |
| 4 | core:expert         | -251   | 26.3% | 13% | 0%  | 0%  | —    | 93%  |
| 5 | core:expert?swing=2 | -609   | 3.1%  | 5%  | 0%  | 0%  | 7%   | —    |

League, own openings (same command with `--opening own --out $R/11-league-own.jsonl`):

| # | player              | rating | score | 1  | 2   | 3   | 4    | 5    |
|---|---------------------|--------|-------|----|-----|-----|------|------|
| 1 | mixer               | 651    | 94.7% | —  | 91% | 93% | 98%  | 98%  |
| 2 | sampler             | 376    | 74.1% | 9% | —   | 88% | 100% | 100% |
| 3 | exploit             | 138    | 55.0% | 8% | 13% | —   | 100% | 100% |
| 4 | core:expert         | -372   | 24.4% | 3% | 0%  | 0%  | —    | 95%  |
| 5 | core:expert?swing=2 | -794   | 1.9%  | 3% | 0%  | 0%  | 5%   | —    |

40 games a pairing, 95% interval about ±15 points; 400 of 400 and 398 of 400 games distinct; 0 faults; mean ms
(CPU) exploit 4.7 (4.2), sampler 4.8 (3.8), mixer 10.0 (8.0); max 68 to 185 ms wall-clock.

Confirmation on fresh seeds (`--seed 5001`, 100 pairs; `--seed 7001`, 50 pairs for the engine's own bot):

| Champion against | Opening | Games | Score | 95% interval | mean / max ms |
|---|---|---|---|---|---|
| `core:expert` | book | 200 | 89.8% | 85.8 to 93.7 | 8.9 / 117 |
| `core:expert` | own | 200 | 93.0% | 89.6 to 96.4 | 9.3 / 230 |
| `sampler` | book | 200 | 91.5% | 87.9 to 95.1 | 7.1 / 75 |
| `engine:expert` | own | 100 | 94.0% | 89.5 to 98.5 | 7.9 / 93 |

**Is a win only a prediction of the deterministic baseline?**
- `exploit` predicts the expert's bid exactly: 100% against it (80 games). `sampler` draws its guesses around the
  expert's own formula: also 100%. `mixer` models no rival: 88% and 98% in the leagues, 89.8% and 93.0% confirmed.
  So about ten points of a score against this baseline are a prediction of it, and they are worth nothing elsewhere:
  `exploit` scores 15% against `sampler` and 10% against `mixer`, `sampler` 11% against `mixer`.
- The usual control, a noisy baseline, does not work in this game: the expert with its budget swung by ±2 coins
  scores 7% against the expert, with ±1 coin 3.5% (1.0 to 6.0, 200 games, `$A duel --game link-auction --a "core:expert?swing=1" --b core:expert --pairs 100 --seed 15001`).
  The swing can only lower an all-in bid. A weaker baseline is not an unpredictable baseline.
- So the ranking is the league among entrants, and the test for prediction is `spy` below.

Second round (one step): `mixer?coin=250` (a coin kept is worth more) against `mixer` 59.5% (50.5 to 68.5, 100
games), then on fresh seeds 61.0% (55.0 to 67.0, 200 games); against `sampler` 94.0% (88.7 to 99.3, 100 games),
against `core:expert` 88.0% (81.4 to 94.6, 100 games). `mixer?coin=0` against `mixer` 40.5% (33.4 to 47.6).
(`$A duel --game link-auction --a "mixer?coin=250" --b mixer --pairs 100 --seed 21001`.) Not done: ablations of the
champion's parts, a multi-seat table (the game has two seats), entrants by subagents, tuning of any number.

## The secret-bid check (the skill has no stage for it)

`spy?of=X` knows X's code but not its random draws: it runs X six times on the same public board, takes the bids as
the forecast, and plays the best bid against them. `$A duel --game link-auction --a X --b "spy?of=X" --pairs 20 --seed 9001`:

| X | X's score against its spy | 95% interval | Games |
|---|---|---|---|
| `core:expert` | 0.0% | printed as 0.0 to 0.0 (all 40 lost) | 40 |
| `exploit` | 0.0% | same | 40 |
| `sampler` | 0.0% | same | 40 |
| `mixer` | 12.5% | 0.4 to 24.6 | 40 |

For scale: `mixer` scores 90% against `exploit`, which is the spy of the wrong player. On 152 bid positions the
champion's most likely bid has probability 52.9% on average, its mix holds 8.1 bids, and on 23% of positions it is a
single bid. Not measured: a longer solve (`iters`) or the full bid grid, a spy that learns from the bids revealed
during a match instead of reading code.

## Stage 3: decision tables and ladders

Positions: `node $K/positions.ts --game link-auction --seats 2 --n 300 --out $R/positions-2p.jsonl` (148 marks,
152 bids; rounds 3 to 67, median 11). Tables: `node $K/table.ts --game link-auction --positions $R/positions-2p.jsonl --options "<set>" --playouts 40 --workers 3 --out $R/table-<set>-2p.jsonl`,
ladders: `node $K/ladder.ts <table> --learn 2 --rule "<rules>"`. Points are per decision.

| Option set | Yardstick | Positions | Best fixed option | Headroom of a perfect chooser (95%) | Learned rule (held out) | Best hand rule | Real games |
|---|---|---|---|---|---|---|---|
| Strategies: mixer, sampler, exploit, expert | cheap policy | 300 | mixer 53.8% | +7.6 (5.6 to 9.6) | +0.7 (−0.8 to 2.1) | −0.3 | wrong order: see below |
| Strategies, same | `--policy "sampler?lines=1&n=8" --commit` | 60 | mixer 96.0% | −0.2 (−1.8 to 1.4) | 0.0 | −20.8 | league order reproduced |
| Champion's top 3 | cheap policy | 300 | k=1 53.0% | +7.3 (5.3 to 9.3) | −0.6 (−2.4 to 1.3) | +0.1 (−2.1 to 2.3) | judge chooser 15.0% against the champion |
| Champion's top 3 | `--policy "sampler?lines=1&n=8"` | 150 | k=1 57.2% | +1.6 (−1.1 to 4.3) | −2.3 (−4.5 to −0.2) | +0.3 (−2.8 to 3.4) | — |
| Champion's styles (coin 40 / 100 / 15) | cheap policy | 300 | balanced 53.5% | +0.2 (−0.2 to 0.6); options differ on 9.3% | −0.0 | +0.1 | — |
| Champion's styles (coin 40 / 250 / 0), bids only | cheap policy | 152 | cautious 54.8% | −0.0 (−0.7 to 0.7); differ on 25% | −0.3 | +0.1 | cautious 59.5%, bold 40.5% against balanced |
| Champion's styles, same, bids only | `--policy "sampler?lines=1&n=8" --commit` | 100 | cautious 94.3% | 0.0 (−2.3 to 2.3) | +0.5 (−1.2 to 2.2) | 0.0 | same |
| Champion's styles, same, bids only | `--policy champion --commit` (the rival is the champion) | 45 | cautious 75.6% | −4.0 (−10.3 to 2.3) | 0.0 | −7.2 | order reproduced |
| Expert's styles (budget ×1 / ×0.6 / ×1.5), bids only | cheap policy | 152 | bold 48.3% | +4.5 (1.9 to 7.0) | +0.4 (−2.4 to 3.3) | −0.1 | wrong order: see below |
| Expert's styles, same | `--policy core:expert --commit` | 152 | balanced 63.8% | −0.5 (−2.0 to 1.0) | 0.0 | 0.0 | order reproduced |

Hand rules tried (each with its opposite where it makes sense): `stake=win:bold;stake=high:bold;stake=low:cautious;balanced`
("spend when the game is at stake"), its opposite, `coinLead>1:bold;coinLead<-1:cautious;balanced`,
`marker=true:cautious;bold`, `phase=mark:exploit;mixer`, `canLose=true:sampler;mixer`, `marker=true:k=2;k=1`.
None is above the best fixed option outside its interval in any table.

**Yardstick check.**
- Strategies, cheap policy: mixer 53.8%, exploit 53.1%, sampler 52.1%, expert 51.0%. The champion is above the
  baseline (2.8 points, interval −5.4 to −0.3 for the baseline), which is what the check asked for when this run
  began. But the three entrants are not told apart, and `exploit` is level with a champion that beats it 90% of the
  time. With `--commit`: mixer 96.0%, sampler 84.6%, exploit 49.6%, expert 7.7%, the league's order.
- Expert's styles: cheap policy says bold 48.3% ≈ balanced 47.9% > cautious 39.4%. Real games against the expert:
  cautious 0.0% (0 of 200), bold 38.3% (31.5 to 45.0). `--commit` says balanced 63.8% > bold 47.8% > cautious 0.2%.
- Champion's styles: real games say cautious 59.5% > balanced > bold 40.5%. The `--commit` table against a light
  `sampler` says all three are 94%: that rival loses to every option, so the table has no room to show a difference.
  Against the champion itself (`--policy champion --policy-budget 3 --noise 0.15 --commit --playouts 8 --limit 45`
  on `positions-2p-bid.jsonl`, 186 s) the table says cautious 75.6% > balanced 66.5% > bold 63.9%, the order of the
  real games, and no headroom: always cautious is the best chooser.
- Top 3, cheap policy: the check in real games, `$A duel --game link-auction --a "choose?set=top3&by=judge:10" --b champion --pairs 15 --seed 13001`:
  15.0% (1.6 to 28.4), 30 games, 140 ms a decision. The table's +7.3 points are not real.

Why the cheap yardstick misleads in this game: a bid has no value of its own, only a value against the rival's bid.
Playouts by the expert policy value a bid against the expert's bid, and the expert against itself is a game where
both always bid the same. So the "perfect chooser" of such a table is the best reply to the expert, which is what
`exploit` already is. What captures the headroom that is real: nothing in these sets. One style is better everywhere
(the cautious champion), which is a better default and not a choice.

## Stages 4 and 5: decision AI and LLM (defined, not asked)

- Option sets in `lab.ts`: `top3`, `styles` (champion, coin 40 / 100 / 15), `styles0` (expert budget), `strategies`.
  Rules in `lab.ts`: `stakes`, `purse`.
- Card (`card.ts`): the rules in five sentences; the 19×19 board from the seat's side (Y, R, the marked points as
  1 2 3); a standing paragraph (round, who marked and so who wins equal bids, both seats' coins, points that finish
  five, the shape lead, and per marked point what it is worth to each side and whether it can end the game now);
  each option as words plus what code can say without knowing the rival's bid (coins held next round, the points
  taken if the rival bids as the built-in bot does).
- Prompts (`model.ts`): `keep` (options in the bot's order, keep the first unless another clearly wins or saves the
  game), `blind` (shuffled, no hint), `stance` (shuffled, options labelled cautious / balanced / bold, with when to
  spend and when to save), `read` (as stance, but the question is what the rival will bid).
- Adoption: **nothing to adopt and nothing to ask.** No set has headroom outside its interval under a sound
  yardstick, so by the skill's rule no set goes to stage 4. No model was called; no number exists for any model.

One rendered question (`node botlab/games/link-auction/render.ts $R/table-strategies-2p.jsonl --prompt blind --phase bid --row 3`), 2,708 characters:

```
--- state ---
Point Gomoku, two players on a 19×19 board. Each round one player (the marker, alternating) marks three empty points in a line. Then both players secretly and simultaneously bid coins on each of the three points (at least 1 each, at most their coins in total). The higher bid takes the point; an equal bid gives it to the player who did NOT mark. All bid coins are spent. After the round each player holds 10 + half of the coins they did not spend (rounded down). A run of exactly five of your stones in a row (any direction) wins; six in a row does not count.
Each option is one possible decision, followed by what the code can say about its result.

    A B C D E F G H J K L M N O P Q R S T
 1  . . . . . . . . . . . . . . . . . . .
 2  . . . . . . . . . . . . . . 1 . . . .
 3  . . . . . . . . . . . . Y . 2 . . . .
 4  . . . . . . . . . . . . . Y 3 Y . . .
 5  . . . . . . . . . . . . . . R . Y . .
 6  . . . . . . . . . . . . . . . R Y Y .
 7  . . . . . . . . . . . R Y Y Y Y R R .
 8  . . . . . . . . . Y Y Y R . Y R R R .
 9  . . . . . . . . . . R . . R . R R . Y
10  . . . . . . . . Y Y Y R R Y Y Y Y R Y
11  . . . . . . . . . . . R R Y . R . . Y
12  . . . . . . . . . . R . . Y R . . . R
13  . . . . . . . . . Y Y Y R Y . . . R .
14  . . . . . . . . . . R . . R . . R . .
15  . . . . . . . . . . . R . . R . . . .
16  . . . . . . . . . . . . R Y Y Y . . .
17  . . . . . . . . . . . . . . . . . . .
18  . . . . . . . . . . . . . . . . . . .
19  . . . . . . . . . . . . . . . . . . .

Round 22, 63 stones on the board. You are Y. You marked this round: equal bids go to the rival.
Coins: you 11, rival 11.
Points where one more stone finishes five: yours none; the rival's none.
Shape over the whole board (higher is better for you): +2157.
Point 1 (P2): for you two (9), for the rival two (12).
Point 2 (P3): for you open four (2033), for the rival little (6); taking it (with the others you need) WINS now.
Point 3 (P4): for you open three (306), for the rival open two (36).

--- instructions ---
You are Y. Choose the option that gives you the best chance to win the game.

--- options ---
o1: bid 2/1/2 on points 1/2/3 (5 of your 11 coins) → you would hold 13 coins next round. If the rival bids as the built-in computer does (1/9/1), you take points 1, 3.
o2: bid 1/8/2 on points 1/2/3 (11 of your 11 coins) → you would hold 10 coins next round. If the rival bids as the built-in computer does (1/9/1), you take point 3.
o3: bid 1/9/1 on points 1/2/3 (11 of your 11 coins) → you would hold 10 coins next round. If the rival bids as the built-in computer does (1/9/1), you take no point.
o4: bid 2/1/6 on points 1/2/3 (9 of your 11 coins) → you would hold 11 coins next round. If the rival bids as the built-in computer does (1/9/1), you take points 1, 3.
```
(Listed order here: exploit, sampler, expert, mixer.) With `--prompt stance --labels "balanced=balanced;cautious=cautious;bold=bold"`
on `table-styles-2p.jsonl` the options read `o1: [cautious] bid 1/8/2 … o2: [bold] bid 1/2/8 … o3: [balanced] bid 2/1/6 …`
and the instruction is "You are Y. Choose the bidding style that gives you the best chance to win the game from this situation."

A known flaw of this card: the line "WINS now" is printed for a point the seat cannot take (the rival has as many
coins and wins equal bids). The card states a stake, not a chance.

## Stage 6

Skipped as the skill says (two seats). The game's own psychology, secret bids, is measured in "The secret-bid check" above.

## What the kit could not express (worked around inside this lab)

- **Two decisions at the same time, each hidden from the other.** The kit's model has one mover at a time and hands
  the whole state to every strategy it calls. Here the core takes the bids one after the other and seals the first
  in a module-private map; `askable` keeps only bid positions with nothing sealed. `imagine` was not needed.
- **A value against a hidden reply.** A decision table values an option against the yardstick's reply only. It has
  no way to value it against several rivals, or against the worst one.
- **`seeded(n)` starts near n × 0.00006.** Seeds a fixed step apart give nearly the same first number. `lab.ts`
  hashes its seeds; `mixer` draws with the third number of its source, because `table.ts` seeds an option with
  `131·row + option + 1`. The cheap tables for `strategies`, `top3` and `styles` were built before that change.
- **No filter by kind of decision.** Marks and bids are different decisions; style sets only differ on bids. The
  bid-only tables were made by filtering the files by hand.
- **No noise setting for the cheap yardstick.** `table.ts` judges at noise 0.25, `positions.ts` plays at 0.4. With
  the first policy (every decision noisy) games lasted 8 rounds instead of 46; the policy now strays with chance noise².
- **No preview of a question.** `ask.ts` stops without a key; `render.ts` reads the kit's `question.ts` directly.

## Not measured

Any model (decision or chat) on any set; `direct` play; a time-limited entrant; ablations of the champion; the
champion's top 3 against the champion itself as the yardstick (its styles were: 45 positions); the tables for the recommended default
(`coin=250`); the per-decision time on a quiet machine; max CPU time per decision in the arena's table (the lab
records it in `detail.maxCpuMs`, the report does not print it).

## To ship any of this

The engine's bot behaviour is a spec decision (GAMES-13 for this game, GAMES-11 for the levels). Replacing the
expert's bidding with the champion, fixing `beginner` = random, or breaking the expert's mirror tie are spec changes:
take these numbers to `/gusta-sketch`. Nothing under `packages/`, `apps/` or `spec/` was touched.
