# GAMES Game catalogue and series
> r47 | Original family games inspired by the researched Season 3 catalogue and a hall of fame of praised season 1 and 2 matches

## decisions
- GAMES-1 [o] Provide the playable matches and their stages in the catalogue below. Build each match around the type of play in its reference. Use original content, board layouts, piece designs and art. →! ARCH-4
  - Reference evidence comes from the previously reviewed episode explanations and [game index](https://www.puzzlthink.com/ko/survival-games/devils-plan-3), with [additional puzzle references](https://quoridorgame.com/ko/season/3/) and the [exile rule record](https://namu.moe/w/데블스%20플랜%3A%20데드%20어게인/유배지). The [broadcast audit](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261203-audit06.md) records source evidence, verified gaps, and one check per entry.
- GAMES-2 [o] The host picks one game after participants gather in the lobby. Require the game's minimum occupied count and cap starts at its broadcast field. An inherently multiplayer table can use manual bot seats. The same lobby and participants are available after results. The host chooses the game step, preset to step 3, and sees the values it sets. A game without steps shows "-" instead. →!GAMES-21 The picker displays the selected game's progression, and the game applies its own round count and end condition.
  - The picker has three steps. The first chooses a bundle: 1·2 레전드 게임 or 데블스 플랜 3 (→!GAMES-23). The second lists every game of that bundle, with no filter by kind, and goes back to the bundles. Choosing a game opens the third, which shows that game with its step control or "-", the bot level and progression where they apply, the level's values and the start button, and goes back to the list. ← a start bar under the list took a quarter of the window (owner 261208)
  - Practice chooses the bundle the same way. A tournament series keeps its preset season 3 games and shows no bundle step. →~PLAY-7
- GAMES-3 [o] Each puzzle round or self-contained match contributes between zero and one point. Each game's score is that fraction of its maximum round points, rounded to an integer out of 100. The series total sums those game scores. The highest total wins and equal totals share the rank.
  - The puzzle and validation are server authoritative. The round screen displays the current game and round, the participant's current game score, and their series total.
  - At the end of a game the host can start the next one. The final results show totals and individual game scores. Rematch resets scores and retains the ordered games. A room with one game still works.
- GAMES-4 [o] Give each selectable game its own tabletop cover depicting that game's pieces or a recognizable move. Use the same cover in the game picker and tournament introduction. Cube Count uses its ivory ceramic cube assembly. →! DESIGN-2
- GAMES-5 [o] List game choices by the first episode in which the reference game was played, then its order within that episode. Use the broadcast names as the displayed titles. Show the first episode and match directly below the title in the catalogue and during play.
  - The [episode timeline](https://www.namu.moe/w/데블스%20플랜:%20데드%20어게인), the [episode 1 recap](https://onlogon.tistory.com/45), the [episode 2 recap](https://onlogon.tistory.com/46), and the [episode 8 recap](https://onlogon.tistory.com/73) establish the debut episodes. Count the Rectangles was played again in episode 12. The first Divine Test attempt was in episode 8. The [semifinal recap](https://www.namu.moe/w/데블스%20플랜:%20데드%20어게인/6일차) places the exile final before the main match.
  - The captions confirm the order within episodes [7](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E07.en.html), [8](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E08.en.html), [10](https://subtitlely.com/subtitle/dtbo5m70peekb8l870jponua), and [12](https://subtitlely.com/subtitle/b50b8yjzyww4t0yiwuci7v9s).

- GAMES-6 [o] Give each player the room's configured starting pieces, from zero to ten. Default to one in new room forms. Pieces belong to one room series.
  - On a lobby game's final reveal, pay the pieces its reference match awards. A game whose reference names no reward pays none.
    - Heavy 13 and Hidden Word pay four pieces to first place. Piggy Bank and Equation Tower pay three. Joint winners split the prize evenly, rounded down.
    - Point Gomoku pays five pieces to a sole winner. Russian Roulette pays one to each survivor. Wall Go pays one to each winner.
    - Mystery Exchange pays one, two or three pieces from final assets of 1.5, 3 or 6 million won. Gem Black Market pays one piece from one final point and two from ten. Auction Bingo pays four for a full board.
    - Either Or and Memory Poker pay the pieces won inside the match. The Divine Test pays ten when the passer chooses pieces.
  - A preset series started through the older API keeps two pieces for first place and one for second. It uses competition ranks and requires a positive score from play.
  - Before the first game and during the previous game's final reveal, players may reserve or cancel spending one piece for the upcoming game. Deduct the piece when the game starts and add five points to its score, capped at 100. Include the result in rankings and the series total.
  - Show balances, reservations, rewards, and the applied score bonus. A casual room keeps earned balances at rematch. Tournament and practice rooms reset balances to the room's starting count. Every rematch clears reservations and bonuses. →~PLAY-7

- GAMES-7 [o] Either Or runs ten linked votes along with the cube, rectangles, Garden and Poker stages. Keep the chosen reserve, priority, team, information, scoring, and eligibility effects when moving between stages. Generate original boards and content for the site.
  - Selection three opens in three steps: winning teams first, then the captains of losing teams, then the solo players. Publish the team results together once both team steps are in, before the solo players choose.
  - After selection five, open the shared Garden table with the current individual scores and cube priority. Garden owns choices six through eight. Add each Garden participant's settled points once and continue at choice nine after the Garden results are shown.
  - At the end of the final stage, display the match outcome. The real match requires at least two occupied seats, with computers added from the lobby.

- GAMES-8 [o] In Flags Around the World, flash local public-domain flag images in a repeated order, then show a short blank interval and a shuffled image-only answer grid. Keep the screen free of country names during observation, selection and feedback. Award a fraction for each correct pick.
  - Look-alikes at step 5 follow the broadcast, which mixed Ireland with Côte d'Ivoire and flags of the same colours in another arrangement. [Episode 12 captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E12.en.html)
  - Standalone games last three rounds. Step 5 observes ten flags at one second each for three passes, waits five seconds, then finds five targets among 25 choices that include look-alikes, in up to one minute. Lower steps show fewer flags for longer and offer fewer choices. →=GAMES-10 The board holds only as many of the observed flags as there are targets, and no other flag on it was shown. Waiting and answering follow the room clock.
  - Acceptance: watch the same sequence in two sessions, see a blank interval, submit a mixture of correct and incorrect images for proportionate credit, and confirm the clock can close a round. [Episode 12 captions](https://subtitlely.com/subtitle/b50b8yjzyww4t0yiwuci7v9s) · [Flagpedia assets](https://flagpedia.net/download/images).
- GAMES-9 [o] Play one turn-based Russian Roulette match on an original digital signal board. Six seats play the reference table, a six-tile ring with two concealed penalty tiles. A smaller table uses one tile per seat so that every penalty lands on a player, with two penalty tiles from five seats and one below five. Every seat starts with 16 private credits. Penalty tiles move when the ring rotates or tiles are swapped.
  - Draw the seat order. Each seat acts in clockwise order once per round. Move the first seat one position clockwise in each subsequent round. Take one action per turn. Inspect two neighboring positions publicly for one credit or privately for two. Rotate the ring one seat for three credits or two for four. Privately contribute one to three credits to a shared pool. Reaching six exchanges the selected two adjacent tiles and resets the pool. Skip exhausted seats and reveal results when half of the seats, rounded up, have exhausted their credits. That is three at the reference table of six. Players away from penalty tiles receive full play credit.
  - Show the active seat, current rotation, public inspection results and actor names in a shared history. Record private actions as such for other players. Show private details and remaining credits to their owner. Occupied computer seats use the same tool and turn rules.
  - Acceptance: act as two separate players. Only the current seat can spend credits. Verify public actions appear to both players, private information stays with its owner, and the match resolves into series results. [Episode 5 captions](https://www.subtitlecat.com/subs/1791/The.Devil%27s.Plan.S03E05.en.html).
- GAMES-10 [o] A game whose puzzle can be sized has five game steps. Step 5 plays the broadcast as the cast played it: its sizes, counts and times, and the kind of reasoning its puzzles demanded. Step 1 is a version a first-time player finishes and enjoys. Steps 2 to 4 fill the distance between them evenly. →!GAMES-21
  - Each step changes the size, choices, constraints, information or time a player handles. A higher step is never easier in any value it changes, and no step goes beyond step 5's broadcast value.
  - Difficulty comes from the puzzle as well as its size. Where the broadcast puzzle was solved by deduction to one answer, every step deals a puzzle with exactly one solution. Check generated puzzles against valid solutions at every step.
  - A game whose challenge is the other players has no steps. Its difficulty comes from the bot level. →~GAMES-11 These are Heavy 13, Mystery Exchange, Russian Roulette, Gem Black Market, Piggy Bank, Auction Bingo, Wall Go 2, Hidden Word, Point Gomoku, HIT STAY, Gradation and Card Janggi.
  - Step values, step 1 to step 5. The level table in `packages/engine/src/levels.ts` holds the exact numbers. A number moves only to keep the steps in order after generator and bot measurement. →=GAMES-21
    | game | 1 입문 | 2 쉬움 | 3 보통 | 4 어려움 | 5 방송 | broadcast evidence |
    |---|---|---|---|---|---|---|
    | Loop Fence | 4×4 | 5×5 | 6×6 | 8×8 | 10×10 with zeros | ep 8: clues 0 to 3 with zeros on one board; the size comes from fan reconstructions [captions](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E08.en.html) |
    | Cube Count | 3×3 base, 2 layers, 5–9 cubes | 4×4, 3, 13–23 | 5×5, 4, 24–38 | 7×7, 6, 70–120 | 10×10, 10, 300–400 | ep 1: one assembly on a 10×10 base, answer 360 [dub transcript](https://scrapsfromtheloft.com/tv-series/the-devils-plan-s03e01-episode-1-transcript/) |
    | Count the Rectangles | 3×3, numbers 1–4, no blanks | 4×4, 1–4, half blank | 6×6, 1–4, 40% blank | 6×6, 1–9, 40% blank | an irregular board with holes, 1–9 and negatives, many blanks, trap targets with no answer or a very large count | ep 1: irregular boards with blanks, negatives at level II, answers from 0 to 114; ep 12 again |
    | Memory Poker | 9 cards, 30 s | 12, 30 s | 16, 30 s | 16, 25 s | 16, 20 s | ep 2: 16 cards for 20 seconds [captions](https://www.subtitlecat.com/subs/1787/The.Devil%27s.Plan.S03E02.en.html) |
    | Spot the Difference | a window ¾ wide and ½ high, 3 changes, 5 marks, 60 s, things appear or disappear | ¾ by ¾, 4, 6 marks, 90 s | full width by ¾, 5, 6 marks, 120 s, a different thing | the whole scene, 5, 6 marks, 150 s, colour | the whole scene, 5, 5 marks, 180 s, colour and small details | ep 6: 3 minutes to look, 2 minutes for five X, a bigger scene in round 3, colour changes missed most [captions](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E06.en.html) |
    | Secret Code | 12 cards, one card shown | 18 cards, position clues | 26 cards, equalities and position clues | inequalities added, fewer position clues | 26 cards, five or six conditions with inequalities and relations, no position clues | ep 7: conditions such as the product of the first and fourth ≤ 50 and the lowest card having the least common colour [captions](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E07.en.html) |
    | Divine Test | 3×3, 10 min | 5×5 with 8 tiles placed, 30 min | 5×5, 30 min | 7×7 with 12 tiles placed, 60 min | 7×7, 60 min | ep 8 to 11: 7×7 from 1 to 49, only the 1 fixed, one hour |
    | Equation Tower | goals 1 move away | 1–2 moves | 2–3 | 3–4 | 3–6 | ep 12: goals took 2 to 7 moves, mostly 3 to 5 [captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E12.en.html) |
    | Flags Around the World | 5 flags at 2 s, find 3 among 9 | 6 at 1.5 s, 3 among 12 | 8 at 1.2 s, 4 among 16 | 10 at 1 s, 5 among 25 | 10 at 1 s, 5 among 25 with look-alikes | ep 12 →~GAMES-8 |
    | Vault | straight 3-cell key | hook 4-cell key placed one way | hook with flips | S 4-cell key with flips | asymmetric 5-cell key with flips | ep 3: twelve identical notched bars woven on a 6×6 lattice, orientation matters; step 5 is the closest flat form |
    | Piece Puzzle | 4 pieces | 5 | 6 | 7 | 8 | ep 6: eight pieces of five types |
    | Symmetry Puzzle | blue, 3 pieces | blue and red, 3 each | three colours, 3 each | three colours, 4 each, an easier green | three colours, 4 each, the jagged green | ep 10 →~GAMES-19 |
    | Equation Code | 5 cells | 6 | 7 | 8 | 9 | ep 14 final |
    | Color Link | 5×5 board, routes of 4 or more cells | 5×5, 5 or more | 6×6, 5 or more | 6×6, 6 or more | 7×7, 6 or more | ep 14 final |
  - Every step of Loop Fence deals a winding loop, and its clues thin out as the step rises. Flags keep three passes and the five-second wait at every step. The Divine Test fixes only the 1 apart from the placed tiles. Spot the Difference's look time grows with the part of the scene shown; its 2 minutes to mark are the same at every step.
  - Either Or plays its Cube Count, Count the Rectangles and Memory Poker stages at the room's step. Garden has no steps.
  - Memory Poker uses a face-up card grid followed by three shared cards and a choice of two hidden positions. Score by five-card poker hand and compare submitted hands without suit tiebreaks. [Episode 2 captions](https://www.subtitlecat.com/subs/1787/The.Devil%27s.Plan.S03E02.en.html).
  - Loop Fence gives clue counts around cells and checks one connected closed loop.
  - Secret Code uses number order within clues, and its code is the four chosen card labels in alphabetical order. A card's number is its letter's place in the alphabet, A=1 to Z=26, and a smaller deck at a lower step keeps the first letters. ← all three broadcast answers (AOQV 55, ANPW 54, CLMS 47) and their conditions fit this; it was not seen on screen
  - The player never orders the code. The rack keeps its cards in alphabetical order as they are placed, so a full rack is the code as written, and a typed code is read in any letter order and either case. ← the test is finding the four cards; the order is only how the code is written down
  - Spot the Difference shows one illustrated scene for the step's look time, blanks it for 10 seconds, then shows the altered scene for 2 minutes. Each player privately places up to the step's number of X marks on it. An X scores one point when its centre falls on a changed place, with a finger-sized margin around the place, and a place scores once. Three rounds use three different scenes, and a tie on the elimination line replays with another scene and two thirds of the look time. [Episode 6 captions](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E06.en.html)
  - A scene is a background with 24 to 30 changeable things layered on it at free positions. Farther things are smaller, and things overlap in front-to-back order. No grid divides the scene. ← a grid with one thing per cell reads as stickers on a board, and a player learns its few places
    - Every thing can be gone, and it has one or two more states that suit it: a different thing, a colour or a small detail. Any two states of a thing differ only in that thing. ← a few pictures deal a practically endless number of problems
    - The original shows a state of every thing. The altered scene moves as many things as the step's changes to another state whose change is a kind the step allows.
    - A changed thing has at most a tenth of its place covered by the things in front, in both scenes. No two changed places of one deal touch, margins included, so one X never falls on two.
    - Below step 4 the scene shows a window of the step's share, placed anywhere that holds every change. A thing the window's edge cuts is never a change.
  - The scenes are original colour cartoons of everyday places busy with people and animals, none of them the broadcast's fishing spot, market, beach or café. →~GAMES-1

- GAMES-11 [o] Let the host manage computer players one seat at a time in the lobby. Human players can join during the lobby. After starting, display computer players by name and label their results.
  - Computer players solve shared puzzles after a delay, participate in group scoring, and use the turn rules of turn-based games.
  - Bot difficulty has five ordered levels, separate from the five game steps.
    | value | label |
    |---|---|
    | `beginner` | 아주 쉬움 |
    | `easy` | 쉬움 |
    | `normal` | 보통 |
    | `hard` | 어려움 |
    | `expert` | 아주 어려움 |
  - Default the lobby bot difficulty to normal. The host can change the room default and give each occupied bot seat any of the five levels. The seat can return to the room default. Keep the seats and their selections when the group returns to the lobby.
  - In practice mode, show one bot level menu for each computer seat the selected game and progression add, named `컴퓨터 1`, `컴퓨터 2` … as the seats will be named, in that order. One computer seat shows one menu. Each menu starts at the practice bot level, normal by default, and the start seats each computer at its own menu's choice. ← the lobby's per-seat rule, in every game →~PLAY-7
  - Keep each seat's choice when the player returns to the picker or plays the same game again. Keep the game difficulty independent. →~PLAY-9
  - Practice compatibility: a start that names one bot level or AI choice for every computer, from an older app, is still accepted. A computer seat without its own choice uses the room bot level.
  - Compatibility: stored and requested `easy`, `normal` and `hard` keep their names and their place in the order. Older preselected series without a default use the resolved game level. A seat without a valid level uses the room default, then normal. A request that names the game level `easy`, `normal` or `hard` plays game step 1, 3 or 5. →~GAMES-21
  - Every supported game accepts all five levels, both extremes included. Apply each computer's effective level to its solving or answer time and to its decisions. On average a higher level answers no slower and decides no worse than a lower one.
  - Bots of every level keep the original rules, results and public information. They act only through moves a human seat could make and decide only from what their seat may see.
  - Acceptance: the host assigns two bots different levels, starts with the occupied seats and sees both act at the selected levels. Both choices persist after returning to the lobby. All-bot tables at `beginner` and at `expert` finish with valid results in every supported game.
  - Practice acceptance: in a Wall Go practice the player gives the two computers different levels, starts and sees each act at its own level. Both choices persist after 한 판 더 and after returning to the picker.

- GAMES-12 [o] Start Garden only as the stage after selection five in Either Or, using its current scores, priority and original 114-cell park.
  - Draw on the [episode two transcript](https://www.subtitlecat.com/subs/1787/The.Devil%27s.Plan.S03E02.en.html). Draft one tile per seat, in ascending incoming score and then priority. Repeat selections are allowed. Collect private attack or defense, mutual benefit (상생) or rivalry (견제), and tree or manhole selections in that order after the draft.
  - The selected participant places both `+1` and `−1` manholes or one tree on free ground. Complete manhole actions before tree actions. Publicize each installation as it happens. Then place grass tiles in ascending tile number and then priority.
  - Rotate and place by drag, touch or keyboard. Turf can cover a scoring manhole and holes may surround trees. Blocking and previews use the same geometry. In defense, permit removing up to two adjacent grass cells while retaining one connected tile and its numbered cell. In attack, double the base tile score on success and assign −4 on failure. Add manhole adjustments separately.
  - Mutual benefit players pair up by selecting each other. When the pairing time ends, pair those still single in placement order. One player left over stays single and earns neither bonus. Award each pair that places both tiles a shared pool of one point per touching edge. One proposes a split and the other accepts it or takes the even split, which is also the time limit fallback.
  - A rivalry player who places a tile earns five points when nine or fewer of sixteen seats place a tile, their own included. Scale the limit to nine sixteenths of the seats, rounded, and never below one.
  - A board click or tap selects a position until the participant selects another or the turn changes. Pointer movement over the board cannot affect the chosen position. A valid selection enables the placement button. Dragging to a valid square and releasing places the piece directly.
  - Acceptance starts through Either Or with both players. Test that a participant's installation becomes visible to another session, blocks an occupied square, and that the prior scores and priority affect the draft. Cover the named penalties, cutting, shared pool, pointer placement and keyboard placement.
- GAMES-13 [o] Point Gomoku has one shared 19 by 19 board with every point open. Draw the first selector, or give it to the player who waited longer when a tournament names one. The selector alternates and marks three consecutive empty points. Each player privately distributes at least one coin per point. Apply all bids together, with ties going to the player who did not mark the points.
  - Give ten coins per round and carry half of unspent coins. Publicize placed stones while keeping individual bid amounts private. Exactly five stones qualifies as a line. More completed lines break a simultaneous finish. Draw when no line of three empty points remains.
- GAMES-14 [o] Wall Go uses a shared seven-by-seven grid. Draw seat order. Each player places one pawn of either kind in order, then the other pawn in reverse order. A turn moves one pawn and builds one wall on an open edge of its destination within 90 seconds.
  - Square pawns advance one or two squares straight. Round pawns move one square and may then turn left or right for one more. Pawns cannot step through each other. Spend the one break on a wall along the chosen move.
  - End the board as soon as walls separate every player's pawns. Score the cells of the territories a player's pawns stand in and break ties with the largest single territory. A blocked player passes. When the turn time runs out, move a random pawn if none has moved and build the wall on a random open side.
  - Also end the board when no pawn can move in any area that rivals still share, because no wall can be built there again. Such an area scores for no one. This ending is a site rule: the broadcast rules do not cover pawns stuck together.
  - In a three-player game, the first survivor sits out the second board. The other two each have two round pawns on fixed squares and place their two square pawns, the leader first and last. The higher finisher from the first board leads. The second board uses no breaking and awards the other survival slot.
  - A two-player game plays the second-board rules once.
  - The season 2 rules are a variant of this game, started from its legend entry (→!GAMES-23) and never from the season 3 entry. Two to four seats share one 7×7 board and every pawn is of one kind. The bots are shared with the season 3 rules ← one engine keeps the two rule sets from drifting
    - Two seats: four pawns each. Two of each seat's pawns start on fixed squares, four squares mirrored about the board's centre and held in `packages/engine/src/games/boundary.ts` ← site choice, the source names no squares; the other two are placed A, B, B, A. No break.
    - Three seats: two pawns each, all placed in order then in reverse order. Each seat may once a board break one wall beside one of its own pawns and then move in the same turn. Four seats play the three-seat rules ← site rule, the source has no four-seat rules.
    - A turn moves one pawn zero, one or two squares, a two-square move straight or with one turn and never through a pawn or a wall, then must build one wall on one of the four edges of that pawn's square; the board's edge counts as a wall. A turn lasts 90 seconds; when it runs out no pawn moves and a wall goes on a random open edge of a random own pawn.
    - The board ends when walls separate every seat's pawns. A seat scores the cells of the areas that hold only its pawns; where pawns of different seats are stuck together with no move left, each counts only the squares its pawns stand on. Ties by the largest single area, then shared.
  - The `expert` bot plays a move-and-wall turn by a tree search over whole turns, each a move with its wall, that stops after a fixed work of 60,000 child evaluations ← measured 261209: against the three-turn reading it replaces, it won 93.0% (87.4–98.6) of 100 two-player games with seats and openings swapped, and 76.0% (68.0–84.0) of 100 against the same search stopped at 30,000 →~GAMES-11
    - It is the lab search `mcts` in `botlab/games/wall/` with `work=60000`, `reuse=0`, `bk=10` and its other defaults. On the season 3 rules, which the lab plays on two and three seats, the engine plays the same move as that search in every position.
    - The lab has no season 2 rules, so on every season 2 table the engine is held only to giving the same legal move for the same position.
    - Each node values its children by a one-turn board reading. A two-player value is a win chance from the territory lead; on three or four playing seats only first place counts, and every seat in the search plays for its own value.
    - A finished board is valued as the game scores it: 1 for a lone winner, 0.5 for each of several tied winners and 0 for the rest. On the season 3 three-seat first board, placement order settles the last tie, as the game picks its first survivor.
    - On three playing seats a seat that still holds its break counts it as 10 cells of value ← measured 261209, 3-player, beside two three-turn seats, 90 games: it survived the first board in 98.9% and took first place there in 60.0% (49.7–69.5)
    - Four seats, a season 2 table only, use the three-seat search and constants: 60,000 child evaluations, each seat for its own value, a held break worth 10 cells ← site rule: the four-seat rules are the site's own and no lab search reads four seats, so the strength there is not measured
    - Nothing carries over between turns and nothing is drawn at random, so the same position gives the same move on any machine. Equal visits go to the higher mean value, then to the earlier move in the one-turn reading's order.
    - One search serves a turn: the wall step plays the wall chosen with the move.
    - A move takes about 40 ms on average and under 0.3 s at most ← measured 261209: 38 ms on average and 104–139 ms at most, against about 100 ms and 128–215 ms for the three-turn reading through the engine. The server computes it in line with every room.
    - Its placement, the lower levels and the board reading stay. GAMES-20 tunes `normal` and is unaffected; `expert` only rises above its floor. →~GAMES-20
    - `hard` stays as it is, so the step from `hard` to `expert` widens ← measured 261209 on a league of 17 candidates over 1,632 games: the search rates 828, the three-turn reading 313 and `hard` -231

- GAMES-15 [o] Heavy 13 uses three shared stands and private rock and color inventories.
  - Each player commits a rock with a color chip. Place wild colors first, then higher weights, then seat priority. Allow one pass if another player is still waiting. The wild chip can use any stand.
  - At a sum of thirteen or more, remove the existing rocks and count each as one penalty. Keep the new rock. The latest penalty sets the next first seat. All levels play two sets of seven without clearing the stands.
  - Rank by least penalty. During a tie the earlier penalty ranks higher. The game has no steps, and every match starts with three empty stands. →~GAMES-10

- GAMES-16 [o] Every lobby choice starts a dedicated playable match. Play its internal stages in the order defined for the parent match. Remove the earlier question-form substitutes and close any fallback to them. Use live shared boards and private holdings where the source game calls for them. Draw on the documented mechanics while creating original layouts, cards, pieces and other visuals.
  - Test the core action and end of each match with separate players wherever the game is competitive. The supplied rules and the [match action comparison](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261203-tabletop.md) identify the specific interaction and visibility requirements. Record site adaptations where exact show information is unavailable or a standalone room needs different timing.
  - Hidden Word scores the association from the entered hint to the secret. Reversing the words can change the score. Every pair shares one non-decreasing conversion to half-point game percentages. An exact match scores 100%; a submitted hint at 95% or higher starts guessing. The display is a game score, not a survey probability.
    - Combine non-negative word, shared-concept and closest-sense evidence with directional evidence from Korean sentences, descriptions, links and masked-word prediction. A category may evoke a familiar example more strongly than the reverse. No fixed hierarchy bonus, per-pair override, transition gate, cap or per-answer quota applies.
    - Compile scores, closest hints and bot choices offline from versioned sources. Preparation and play read the same local data. A meaning or retrieval rank alone does not qualify an extra input for a game percentage.
    - Fit the common scale on grouped broadcast evidence and check game pace on separate bot seeds. Check both directions against human associations, reporting Korean first responses separately from prompted ratings and translated surveys. Keep the intuitive ordering target of no flipped pairs, Korean WS-353 Spearman, missed and premature broadcast transitions, and ordinary and low score errors.
  - Computer presenters use familiar Korean nouns connected to the envelope word's intended meaning. Earlier hints narrow the field and later hints point more directly to the answer, with progression set by bot difficulty. Players can enter any supported common or proper noun.
  - See the [Hidden Word episode evidence and room acceptance](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261203-hidword.md).
  - These rules follow the dealer's narration in the official subtitles. The [broadcast comparison](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261204-bcast.md) lists the evidence.
    - Mystery Exchange awards the prize token when any player ends with ten million won or more. A player who holds, buys or sells a secret stock cannot see their cash while it is sealed.
    - HIT, STAY splits a tied pot evenly. Leftover chips go one each to the tied players in order from the first player.
    - In Piggy Bank, the whole table sees how many black and white coins were added when a bank is passed. The notice expires five seconds after the pass. A new pass replaces it, and opening the bank, starting a reset or ending the match clears it. The notice is the only display of these added counts.
    - During a Piggy Bank reset challenge, show the bank and colour currently being asked and the progress through the questions. Each submitted count is announced to the table once. Show only the latest submission, for up to five seconds, until a new answer replaces it or the result appears. Settle correctness after submission of the full set or expiry of the challenge timer.
    - On the Piggy Bank final rankings, keep sealed banks closed. The coin counts visible there come from an opening already settled as part of a doubt or reset challenge.
    - Spot the Difference tells the players how many places changed: five, as broadcast, from step 3.
    - Piece Puzzle and Symmetry Puzzle pass a player only at the buzzer. A buzz on unfinished work passes nobody and costs nothing. Symmetry pieces rotate but never flip, and nothing confirms a colour before the buzzer.
  - Keep these site rules where the broadcast states none or its ruling cannot run without a dealer.
    - Race puzzles close after 15 minutes at steps 1 to 3, 30 minutes at step 4 and 60 minutes at step 5, and rank unfinished seats by progress. ← the broadcast set no limit and the cast took long at its size
    - A deadlocked first-player auction in Gem Black Market is settled by lot. The broadcast settled it by mutual agreement.
    - Steps with no stated limit get a timer and a default action so that an idle seat cannot stall the table.
    - Memory Poker shows the cards for 20 seconds at step 5, as in the broadcast, and longer at lower steps. →=GAMES-10

- GAMES-17 [o] Each game's regulation rounds, qualification and tiebreaks follow its catalogue entry in `packages/engine/src/catalog.ts`. The [round comparison](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261203-rounds.md) is background for them. Variable matches end when they meet their game-specific objective. Keep older series API settings for existing callers.
  - Cube Count plays a single board with the reference lock and closing rule. →=PLAY-6
  - A Gradation match ends when one player wins two duels in a row. The duel winner stays and meets the player who waited longest. A drawn duel is replayed.

- GAMES-18 [o] While programming Card Janggi, drag an available movement card to a numbered slot, move a placed card to another position, or return it to the hand. Support the same actions by selecting a card and its destination with taps or the keyboard. The next card to be played is first.
  - A card from the hand inserts at an occupied slot and shifts later cards. Moving a card between two occupied slots exchanges their positions. The first empty slot appends to the order.
  - The order stays private, with the existing limits for each deck. Sealing ends edits and the existing public reveal rules apply. →! DESIGN-5

- GAMES-19 [o] Symmetry Puzzle is played on a private bench without a grid. Each seat gets the colour sets of the room's step, a blue, a red and a green set of original polygon pieces at step 5. →=GAMES-10 Join all pieces of a colour into one shape with mirror symmetry, do so for every colour, then press the buzzer once. →!GAMES-16 →!DESIGN-8
  - Evidence: the exile match of 재재, 김동재 and 오현민 in the [episode 10 Korean captions](https://subtitlely.com/subtitle/r64v032o1broptj585fesx7o).
    - Stated by the dealer: complete every colour, press the buzzer once, and no piece may be flipped over. [English captions](https://www.subtitlecat.com/subs/1798/The.Devil%27s.Plan.S03E10.en.html) at 00:21:08.
    - Described by the players in the Korean captions: 현민 pairs up the angles of the blue pieces, and 동재 compares the angles of the irregular, pointed green pieces. The pieces are therefore slanted polygons joined along oblique edges.
    - Established for this site: every piece outline, the number of pieces and the sets. A set has three or four pieces, as its step sets. Never present them as the broadcast designs or counts.
  - Handling: move a piece anywhere on the bench and turn it to any angle, by drag, touch or keyboard. A piece never flips. Pieces may lie over each other while being arranged. Show no grid, target outline or axis.
  - Each set comes from a library of pre-cut, original polygons with a verified example assembly. Deal a set without changing its cuts. Blue is the easiest, with angles that pair up. Green is the hardest, with irregular pointed pieces. Red sits between them. The seed picks the sets and deals each piece at its own angle, apart from the others. The step sets the colours, the pieces per set and whether green is an easier set or the jagged one.
  - Judging happens only at the buzzer. A colour passes when all three hold.
    - No two of its pieces overlap.
    - All of its pieces form one connected shape, joined along edges. A shared corner alone does not join.
    - The joined shape maps onto itself by reflection in a line of any direction. A shape that only matches itself after a turn fails.
  - Judge the geometry of the submitted placement and nothing else. Any passing arrangement counts, wherever it lies on the bench and whether or not it matches the dealt solution.
  - Physical accuracy is a site rule. Use the same board coordinates at every screen size. Facing edges must meet along a segment at least 0.5% of the bench width long, with a perpendicular gap at most 0.2% of the width along that segment. Total pairwise overlap may occupy at most 0.25% of all piece area. On reflection, at most 0.5% of the assembled area may fall outside its reflected footprint. Equality is accepted. Test both sides of each boundary. Include inner holes in the footprint and ignore internal cuts.
  - Moving or turning the entire assembly preserves the answer. No absolute angle has a special acceptance range. A relative angle error is judged by the resulting gap and footprint. The input aid can engage from farther away and then straighten the joint before judging.
  - Snap aid: a piece released or turned close to another piece of its colour settles edge to edge or corner to corner. The aid only aligns pieces. It never tells whether a shape is symmetric.
  - The server holds each seat's placements and judges them. A seat's bench reaches no other seat, and the dealt solution reaches no client. Other seats see only the finish order.
  - Computer seats, rooms, finish-order ranking and the 15-minute cap work as in the other exile races.
  - The free bench belongs to Symmetry Puzzle alone. Piece Puzzle and the vault key keep their square grids and quarter turns.
  - Acceptance: play in a room with a second seat, on a phone screen and a desktop screen.
    - Drag and turn pieces and join an oblique edge with the snap aid.
    - Buzz with a gap, with an overlap and with a shape that only has turn symmetry. Each buzz leaves the seat in the race.
    - Finish all three colours in an arrangement placed away from the dealt solution and pass at the buzzer. The other seat sees only the finish order.

- GAMES-20 [o] A `normal` bot is an even opponent for an average player who has learned the rules, in every game where a computer seat plays against people. A test score such as IQ does not define this player. →! GAMES-11
  - Targets, measured with seats and the first turn rotating over the matches:
    - One on one: a 50% win rate, draws counting half.
    - A table of N seats: the share a symmetric seat gets against a field of equal players, as an average relative rank of 50% with tied places shared, or 1/N of the wins.
    - A survival game: the table's symmetric survival rate.
    - A speed, memory or spatial puzzle: the game's own outcome, such as the first right answer, the finish order or the first score, read as one of the targets above.
  - Estimate: without human match data, report every rate only as a simulated estimate against a reference player, never as measured.
  - Reference player: for each game, a separate scripted player or solver that stands in for an average rules-learned player. It acts legally from what its own seat can see, with seeded randomness, and shares no decision code with the bots.
    - Its rules and times come from the public rules, the visible information and a stated processing unit or solving effort. They are never derived from a bot's current speed or mistake rate, and never picked to reach the target.
    - A puzzle reference is an independent solver or a bounded solving model that builds a legal answer from the public state. Its solving time is sampled from that model and compared with the bot's action time that decides the race.
    - Never used: a bot mirror match between levels, a forced win or loss, an answer read from hidden state, or missed actions and timeouts standing in for a person's skill.
  - Scope: replay the server's own play, action and scoring flow wherever the game allows. Variants with computer seats are measured too, such as the exile Rectangle Count and the Garden and mini games inside Either Or.
    - A game with one participant, or where computer seats never play against a person, gets no win-rate target. The report gives the reason.
    - An action, variant or game the simulation does not cover is never reported as calibrated.
  - Game step: measure at step 3, the default. At other steps a bot's solving or answer time follows the size of the dealt puzzle, so each bot level keeps its order at every step.
  - Tuning: first reproduce the game's current `normal` rate. When it misses the tolerance, change only that game's `normal` judgment, memory or timing parameters.
    - The five levels, the level chosen at the start, and each game's rules, scoring and turn flow stay.
    - Another level changes only as far as needed to restore the order of adjacent levels after `normal` moves.
    - Calibration code is shared only between games with the same basis or engine. No single win-rate correction is applied across games.
  - Representative games: Wall Go and Point Gomoku one on one, and Russian Roulette with six seats. Their simulations and measured rates stand as recorded.
  - Tolerance: tune on short fixed seeds, then verify on independent fixed seeds with at least 400 matches at `normal`. An engine with a single board per match verifies on 400 legal boards.
    - Every game: `normal` within 5 points of its target, so 45–55% for a win rate or a relative rank, and the table average ±5 points for survival. Each level is at least as strong as the level below it.
    - Representative games one on one: `beginner` at most 30% and `expert` at least 70%.
    - Russian Roulette: `beginner` survives at least 10 points below the table's average survival and `expert` at least 10 points above it.
  - Report: for each game, the measure and target, the comparison group, the seeds and sample, the rates before and after with 95% intervals, the reference method, and what the simulation covers and leaves out. The representative games are in the [bot level calibration report](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261206-botcal.md), every other game is in the [all-game calibration report](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261206-gamecal.md). Both state that a human check is still needed.
  - Human check: when human play is available, rules-learned players who finished one practice match play `normal` bots in each representative game, at least 100 matches from at least 10 players per game. Record their win rates with 95% intervals. Retune when the interval leaves the tolerance. Until then the report states that no human comparison has been made.
- GAMES-21 [o] Wherever a game step is chosen, show the values that step sets for the selected game. They change as soon as the level, the game or its progression changes. →~GAMES-2 →!DESIGN-7 →~GAMES-10
  - One source: the shown values are read from the same level table the game's rules read. No screen keeps its own copy of a number or of a level description. ← the shown values cannot drift from play
  - The level table records the values the rules already play with. Showing them changes no level.
  - Steps and labels: `1 입문`, `2 쉬움`, `3 보통`, `4 어려움`, `5 방송`. A new room and a new practice start at step 3. →~GAMES-10
  - A game without steps shows "-" in place of the step control, and nothing can be chosen there. Its values say in one line that the game has no steps, never as an empty list.
  - Content: each value that differs between the steps in the selected game and progression, with its name, the selected step's number and its unit. A rule that only some steps turn on is one named line, such as negative numbers at step 5.
    - A match whose stages are other games, such as Either Or, shows the values of its stages that change.
  - Switching the level briefly marks which values rose or fell against the level shown before.
  - Places, each showing the level currently chosen there:
    - the game picker of a lobby and of practice, for the host who chooses
    - the 한 판 더 choice on practice results →~PLAY-9
    - the game information of a running game, where every participant opens the applied level's values read-only. The host's unsubmitted picker choice is never sent to the others. ← submitting the picker starts the game at once
  - Compatibility: the older names `easy`, `normal` and `hard` mean steps 1, 3 and 5. A level drawn at random at the start, which only the older series API requests, draws one of the five steps and shows each value's range from step 1 to step 5. No picker offers it.
  - Layout: a short summary of one fixed height sits next to the difficulty control, and the full list opens in the existing sheet when the values do not fit there. The summary adds no second scrolling area and never pushes the start or 한 판 더 button out of view.
  - Bot difficulty is not explained in this list. It stays its own setting. →~GAMES-11

| Reference and verified mechanic | Site gameplay | First episode and match |
|---|---|---|
| 양자택일, choices with consequences | ten linked votes with pieces, team selection and four play stages | 1 · 메인 매치 |
| 큐브 세기, count a rotating assembly | retry the shared rotating puzzle after a 20-second lock until all but one solve, with public solve order and a countdown | 1 · 메인 매치 미니게임 |
| 네모 세기, count rectangles with target sum | claim the buzzer, make a public call and lock a wrong team for that grid | 1 · 메인 매치 미니게임 |
| 잔디 깔기, place tiles for area and features | play the shared 3D park between selections five and nine of Either Or | 2 · 메인 매치 미니게임 |
| 기억 포커, memorize card positions and form a hand | play a blind card ladder using physical markers and three community cards | 2 · 메인 매치 미니게임 |
| 무거운 13, shared loads and capacity | commit rock and chip; move a rock to a shared stand and carry the stack to the next round | 2 · 감옥 매치 |
| 생활동 비밀금고, solve a hidden physical lock | discover the recess, rotate key pieces and navigate past the guarded path | 3 · 생활동 히든 스테이지 |
| 미스터리 거래소, infer changes in stock prices | buy and sell, research price signals and settle portfolios after the live market | 4 · 메인 매치 |
| 러시안 룰렛, sequential hidden-state deduction | spend credits and use tools on a shared ring of signal tiles | 5 · 감옥 매치 |
| 피스 퍼즐, fit pieces to a silhouette | turn and place eight original pieces on the target block silhouette, then press the buzzer | 6 · 유배지 매치 |
| 달라진 그림 찾기, spot changes after memorizing | look at an illustrated scene, wait through the blank, and mark the changed places on the altered scene privately | 6 · 유배지 매치 |
| 비밀 코드, satisfy filters over a labeled set | claim the buzzer and privately lock four cards in the labeled rack | 7 · 유배지 매치 |
| 보석 암시장, exchange collectibles | trade hidden holdings, bid and score actual collections | 7 · 메인 매치 |
| 울타리 치기, close a single loop | draw a connected loop on the board and mark excluded edges | 8 · 유배지 매치 |
| 돼지 저금통, track coin movements | pass concealed banks, declare contents and challenge a claim | 8 · 감옥 매치 |
| 신의 시험, complete equal line sums | place the numbered blocks around a fixed 1 on a 7×7 board | 8 · 유배지 히든 스테이지 |
| 경매 빙고, bid for shapes toward a board objective | seal named boxes, bid physical denominations and place won shapes on a private board | 9 · 메인 매치 |
| 대칭 퍼즐, form a symmetrical shape | turn original polygon pieces to any angle without flipping, join each colour into one mirror-symmetric shape on a free bench, then press the buzzer | 10 · 유배지 매치 |
| 벽바둑 2, enclose territory with walls | move pawns, build walls, and claim enclosed territory | 10 · 감옥 매치 |
| 히든 워드, infer a related word | hide an original word in an envelope and use semantic clues to guess an opponent's word | 11 · 메인 매치 |
| 만국기, recognize flags from memory | watch repeated flags and use image-only choices with per-flag scoring | 12 · 유배지 매치 |
| 수식의 탑, arrange values and operations | transfer and flip blocks to meet the targets on a persistent shared tower | 12 · 감옥 매치 |
| 포인트 오목, spend points on contested locations | select three shared points, bid coins privately, and make exactly five | 13 · 유배지 최종전 |
| HIT, STAY, decide when to draw near a limit | reveal a card, play betting and hit/stay stages, and settle the pot | 13 · 메인 매치 |
| 그라데이션, infer positions or values in sorted containers | build a private cup arrangement and duel by uncovering and guessing | 13 · 감옥 매치 |
| 카드 장기, program movement before play | seal a movement-card program, then move or capture pieces on a shared board | 14 · 결승 1회전 |
| 컬러 링크, connect matching endpoints without overlap | place paired colors, challenge an arrangement, then trace noncrossing paths | 14 · 결승 2회전 |
| 수식 신호등, infer an expression from symbol feedback | compose a private equation and exchange positional signals in a duel | 14 · 결승 3회전 |

- GAMES-23 [o] The catalogue has two bundles the host chooses before a game. 데블스 플랜 3 holds every game listed under GAMES-5. 1·2 레전드 게임 is a hall of fame: matches of seasons 1 and 2 that viewers and critics praised, each inducted with the reason. →!GAMES-1 →~GAMES-5
  - Each entry is a site game built on the type of play of its reference match (→=GAMES-1). Its title is the site's own and never a name the broadcast coined, in Korean or in English; the common name of a traditional game played before the broadcast may stand. Its art, boards, pieces and cards are the site's own and copy no broadcast set, prop or cast member. One line under the title gives the season, the episode and the match type, as GAMES-5 does for season 3.
  - A reference whose later form already plays on the site enters as a variant of that game and gets no new title. →=GAMES-14
  - An entry is chosen on four conditions: its praise is confirmed by a source (a wiki's reception section, an article, a review); two or more seats can play it online under one on-screen rule set to the end, so no match that rests on multi-day alliances, face-to-face negotiation or a physical set; a computer seat can take part (→!GAMES-11 →!GAMES-20); a reference that reuses an engine or screen comes first. A candidate not chosen stays in ideation with the reason.
  - Evidence before rules (→!ARCH-4): the legend evidence report `spec/reports/261209-legendev.md` records for every entry the source of its praise, its episode and match type, and each mechanic as confirmed by a source, a site rule, or contradicted. A mechanic the report marks contradicted is not built another way until this decision is revised; a mechanic the report leaves open is written as a site rule; the catalogue entry carries the episode the report confirms.
  - Entries, in season and episode order:
    | title | reference | type of play | seats |
    |---|---|---|---|
    | 하나와 스물 | 시즌 1 · 10~11화 · 6일차 메인 매치 | build an equation from dealt number and operator cards, bet chips, mark high, low or swing →=GAMES-26 | 2–6 |
    | 외로운 숫자 | 시즌 2 · 2화 · 1일차 감옥 매치 | put out two cards and keep one; the lowest number nobody else kept wins the round →=GAMES-27 | 3–7 |
    | 버티는 손 | 시즌 2 · 4화 · 2일차 감옥 매치 | bid from a hidden time budget by holding a button; the last hand to let go takes the auction →=GAMES-28 | 2–6 |
    | 벽바둑 (시즌 2 규칙) | 시즌 2 · 10화 · 5일차 감옥 매치 | one pawn kind, four pawns each on two seats and two each on more, one wall a turn, one break each on three or more seats →=GAMES-14 | 2–4 |
  - A legend game has no steps; its difficulty is the bot level (→=GAMES-10 →=GAMES-11). A legend game pays no pieces (→=GAMES-6) ← the piece economy follows season 3's reward evidence.
  - During play, in the game information and on the results, a legend game is named by the entry it was started from, with that entry's season·episode·match line, never by the game whose engine it uses. Season 3 games are named as before.
  - The round slot of the status strip shows a legend game's own progress: 벽바둑 (시즌 2 규칙) one board (한 판), 하나와 스물 its round of 10, 외로운 숫자 its round of the rounds its seat count plays, 버티는 손 its auction of 19. Season 3 games keep their round slot ← site choice: the shared lobby count of 3 rounds does not fit these games.
  - In the legend list each entry is an inductee card: a framed cover, the season·episode·match line and one induction line. The bundle step shows one cover per bundle. →!DESIGN-16

- GAMES-24 [x] Nine Men's Morris as a legend entry ← no source praises the season 1 final's match and the season 1 reception page calls it low-level play; it fails the first condition of GAMES-23

- GAMES-25 [x] Knight's Tour as a legend entry ← the reference was a one-player hidden-stage puzzle with no reception found; a shared-board knight race is a game the broadcast never played

- GAMES-26 [o] 하나와 스물 seats two to six players who build equations from dealt cards and bet on them: an equation marked 하이 is judged by its distance from 20, one marked 로우 by its distance from 1. →!GAMES-23
  - Cards: one deck of 52, reshuffled every round: 44 number cards, 0 to 10 in the four tiers 금, 은, 동 and 흑 worth 금 > 은 > 동 > 흑, one card per number and tier; four 루트 cards; four 곱하기 cards. Each seat also holds its own 더하기, 빼기 and 나누기 card for the whole match.
  - A round: every seat pays 1 chip; each seat is dealt one hidden card, shown and returned until it is a number card; then two open cards; a first betting round; one more open card; a second betting round.
    - An open 루트 deals its seat one more number card; the root applies to exactly one number card of the equation. An open 곱하기 makes its seat discard one of its 더하기, 빼기 or 곱하기 cards and deals it one number card; 나누기 is never discarded ← the site's reading of the source. An operator card dealt this way follows the same rule again.
  - Betting: a seat may check while nobody has bet in that betting round; otherwise it calls, raises or folds. A raise never takes the round's bet above the chip count of the seat with the fewest chips in the round. A betting step lasts 60 seconds; when it runs out the seat checks when it may and folds otherwise ← site rule.
  - After the second betting round each seat still in secretly sets a marker, 하이, 로우 or 스윙, and submits within 90 seconds one equation that uses every card it holds, each once; 스윙 submits two equations, one per side. A seat without an equation in time loses the round. Operators apply in the usual arithmetic order, 곱하기 and 나누기 before 더하기 and 빼기, with no grouping ← the cards carry no brackets. Values are real numbers; dividing by zero is invalid.
  - Reveal every equation and marker. The closest 하이 equation and the closest 로우 equation each take half the pot, an odd chip discarded; when every seat chose one side its winner takes the whole pot. A 스윙 seat must win both sides to take the whole pot; a 스윙 that loses either side loses both, and the sides are judged among the other seats ← the site's reading of the source.
    - When only one side has a winning seat, that seat takes the whole pot. When no seat wins either side, because every seat missed its equation time or failed its 스윙, the pot goes back to no seat and carries into the next round's pot ← site rule: missing the time loses the round, so no losing seat gets its chips back.
  - Ties: on 하이 the seat whose largest number card is larger wins, on 로우 the seat whose smallest number card is smaller; the same number is split by tier, the higher tier on 하이 and the lower on 로우.
  - Site rules: two to six seats; 20 chips to start; a seat at 0 chips is out; the match ends after 10 rounds or when fewer than two seats still playing have chips, ranked by chips.
    - When the match ends that way before the 10th round, a carried pot goes to the one seat still playing with chips, as a round's last seat in takes the pot. After the 10th round, or with no seat still playing with chips, it belongs to no one ← site rule: no round is dealt to fewer than two seats, and the seat that stays in takes what the next round would give it.
    - Seats out at 0 chips rank below every seat with chips; a seat that went out in a later round ranks above one that went out earlier, and seats out in the same round share the rank ← site rule, so seats that go out early are not all tied last.
  - Bots: five levels by how many equations they search and how they bet, `normal` tuned to GAMES-20; the level constants live in `packages/engine/src/games/hi-lo.ts`.

- GAMES-27 [o] 외로운 숫자 seats three to seven players who each hold the cards 1 to 8 and win rounds with the lowest number nobody else kept. →!GAMES-23
  - A round: each seat puts two cards face down, one left and one right; all are revealed together; each seat then secretly keeps one of its two; the kept cards are revealed together. A number kept by two or more seats is void. The lowest remaining number wins: its seat scores that many points and one 승리 표식. A round where every kept number is void has no winner ← site rule.
  - A kept card leaves the game; the other card waits out the next round and then returns to the hand. After every sixth round every hand is 1 to 8 again.
  - Survival rounds decide the ranking: at each one the seat with the most points plus one point per 표식 leaves the table with the highest rank still open; the others' points return to 0 and their 표식 stay. Ties by more 표식, then by the more recent round won, then by lot ← site rule. The last three seats play six more rounds and the same total ranks them.
  - Survival rounds by seat count ← site rule, the broadcast played seven: seven seats 3, 6, 9 and 12 then rounds 13–18; six seats 3, 6 and 9 then 10–15; five seats 3 and 6 then 7–12; four seats 3 then 4–9; three seats play rounds 1–6.
  - Each step, putting out two cards and keeping one, lasts 30 seconds; when it runs out the choice is drawn at random among the legal ones ← site rule. Hands, waiting cards and the card not kept are private until their reveal; the cards every seat has used are public.
  - Bots: five levels by how they read the used cards and vary their numbers, `normal` tuned to GAMES-20; the level constants live in `packages/engine/src/games/lone-number.ts`.

- GAMES-28 [o] 버티는 손 seats two to six players who bid time from a hidden budget of 10 minutes each over 19 auctions by holding a button; the last hand to let go wins the auction. →!GAMES-23
  - An auction: every seat holds its button before the count; a seat not holding when the count starts has passed ← site rule. The server counts 5 seconds; letting go inside them passes and spends nothing. From then on each holding seat's budget drains, recorded in tenths of a second, until it lets go. When the last holding seat lets go the auction stops and that seat takes one 승리 표식. A seat whose budget runs out is let go at that instant.
  - When the last hands let go on the same tenth of a second nobody takes the 표식. An auction in which nobody bids has no winner and counts as played ← site rule.
  - The table shows the running time of the auction to the tenth of a second. Nobody's remaining budget is shown, not even to its owner, until the final ranking. After an auction only the winner is announced, never who bid.
  - The server times every hold from the messages it receives, and a tie is judged on those times; a lost connection or a hidden page lets go at the moment the server notices ← site rule. A computer seat lets go at the moment it chose when the auction began.
  - After 19 auctions rank by 표식, then by remaining budget; equal shares the rank.
  - Bots: five levels by how they size their bids and read the winner announcements, `normal` tuned to GAMES-20; the level constants live in `packages/engine/src/games/hold-bid.ts`.

- GAMES-22 [o] Hidden Word draws six envelopes of five different words from at least 2,000 distinct, familiar Korean answers. →!GAMES-16
  - Include everyday nouns across subjects that players can explain with familiar clues. Spelling, spacing and duplicate senses of one displayed word count once toward the minimum. Hint-only words and research rankings do not count.
  - On each successful Hidden Word start, draw all 30 words without replacement, excluding all 30 from each of this room's previous five Hidden Word deals. Count unopened envelopes and unchosen words. After five later deals a word is eligible again. The second round reuses the existing envelopes.
  - The window belongs to the room across rematches, practice 한 판 더, other games and reconnects. Other rooms start independently. A refused start, duplicate start or restored match does not advance it. An already dealt game keeps its envelopes and score edition. No private deal history appears in player or spectator views. →~ARCH-7 →~ARCH-9

## flow
- Open or join a lobby → choose a bundle (1·2 레전드 게임 | 데블스 플랜 3) → choose one game → play the match → shared results → same lobby

## chg
- r47 261209 GAMES-26✎ the match ends when one seat holds every chip → when fewer than two seats still playing have chips; a carried pot at such an end before the 10th round: no one's → the one seat left with chips, no one's when none is left.
- r46 261209 GAMES-23✎ a legend game in play, game information and results: named by its engine's game → by its entry with the entry's line; round slot: the shared lobby count → the game's own progress. GAMES-26✎ a pot no seat wins: undecided → carries into the next round, no one's at the end; seats out at 0 chips: ranked by chips → below seats with chips, a later exit above an earlier one.
- r45 261209 GAMES-14✎ `expert` plays the lab search's move in every position → only on the season 3 rules, the same move for the same position on season 2 tables; a tied finished board on three or four seats gave 1 to the earliest seat → 0.5 to each tied winner, the season 3 three-seat first board unchanged. Four seats use the three-seat search and constants, a site rule.
- r44 261209 GAMES-10✎ Spot the Difference: 4×4 regions in three states → 24–30 free, overlapping things in two or three states; shown part: whole regions → a window of the same share placed anywhere.
- r43 261209 GAMES-23✎ entries 하나와 스물, 나인 멘스 모리스, 벽바둑 (시즌 2 규칙), 기사의 여행 → 하나와 스물, 외로운 숫자, 버티는 손, 벽바둑 (시즌 2 규칙). GAMES-24- GAMES-25- withdrawn. GAMES-26✎ 20 tiles with free operators → 52 tiered cards with operator cards, 하이·로우·스윙, 90-second equation. GAMES-14✎ variant two pawns and no break → four pawns on two seats, two each with one break on three or four. GAMES-27+ 외로운 숫자. GAMES-28+ 버티는 손.
- r42 261209 GAMES-2✎ picker of two steps → three, a bundle first. GAMES-14✎ season 2 rules added as a variant started from the legend entry. GAMES-23+ two bundles, the 1·2 legend hall of fame with its title rule, selection conditions, evidence report and four entries. GAMES-24+ Nine Men's Morris. GAMES-25+ Knight's Tour. GAMES-26+ 하나와 스물.
- r41 261209 GAMES-14✎ the `expert` turn read three turns (8, 5 and 4 best), each seat for its own lead on three seats, priced a break by how open the board is and kept a three-seat move within 0.3 s by narrow widths → a deterministic tree search over whole turns stopped at 60,000 child evaluations, a held break worth 10 cells on three seats, about 40 ms a move; `hard` unchanged.
- r40 261209 GAMES-16✎ closeness and broadcast fitting → entered-hint-to-secret association checked against surveys and play speed. GAMES-22+ at least 2,000 everyday answers with all 30 words of the room’s previous five Hidden Word deals excluded.
- r39 261208 GAMES-14✎ on three seats the `expert` reading read every rival as playing against the bot and priced every break at 2.5 → each seat plays for its own lead, an `expert` reading prices a break by the share of the board still open, at least 2.5, and a three-seat move stays within 0.3 s.
- r38 261208 GAMES-14✎ the `expert` three-turn reading drew equal best values at random → takes the move ranked earlier by the one-turn reading.
- r37 261208 GAMES-14✎ the `expert` bot read its 8 best moves against 4 rival replies (two turns) → three turns: 8 of its own, 5 replies of the next seat, 4 of the following seat, pruned; placement, lower levels and the board reading unchanged.
- r36 261208 GAMES-11✎ practice: one bot level for every computer seat → one menu per computer seat, named 컴퓨터 1, 컴퓨터 2 … in seat order, each kept on return to the picker and on 한 판 더; a start with one level for all is still accepted.
- r35 261208 GAMES-10✎ GAMES-1✎ Spot the Difference as a grid of prop photos removed, replaced, turned and recoloured → one illustrated scene of 4×4 regions in three states each, marked with X after a look, its shown part, changes, marks and look time set by step.
- r34 261208 GAMES-16✎ Hidden Word scores fitted to each broadcast clue with gates, caps and penalties → one similarity value per hint with non-negative signal weights, the closest sense of a homonym and one monotone curve, checked by an intuitive ordering set, a human benchmark and the broadcast.
- r33 261208 GAMES-10✎ Secret Code checks that the four labels are submitted in alphabetical order → the rack sorts its cards alphabetically and a typed code is read in any letter order and either case.
- r32 261208 GAMES-10✎ GAMES-21✎ GAMES-2✎ GAMES-8✎ GAMES-11✎ GAMES-15✎ GAMES-16✎ GAMES-19✎ GAMES-20✎ three levels below the broadcast and a level control on every game → five steps up to the broadcast, "-" without steps.
- r31 261208 GAMES-2✎ One picker page with kind filters and a start bar under the list → the list of every game, then a second step for the chosen game's settings and start.
- r30 261207 GAMES-16✎ Piggy Bank final disclosure unspecified → record the existing sealed-bank policy and the display of settled openings.
