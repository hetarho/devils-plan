# IDEATION difficulty-redesign
> st:open@261208 | stage:1 | Five game-difficulty steps per game, from casual (1) to the broadcast (5), and "-" where the rules never change

## vision
- Owner, 261208: "모든 난이도에서 규칙이 같은 게임들은 난이도 - 이렇게 설정하도록 하자. 그리고 전반적으로 난이도를 한번 검토해줘 예를들어 울타리치기는 어려움으로 해도 방송보다 쉬운 것같아. 문제를 더 고민해야할 것같아 전반적으로 게임들 하나하나 전수검사하면서 난이도 시스템을 재설계하자 1단계는 일반인들도 가볍게 즐길 수 있는버전이고 5단계는 방송 수준으로 어렵게 해줘. 2~4단계는 그 사이를 잘 매꿔주고"
- Problem: three game levels (쉬움·보통·어려움) whose top is below the broadcast in most puzzles, two games whose 보통 and 어려움 play the same values, and a level control shown for games whose rules never change.
- Core value: step 5 is the broadcast as the cast played it; step 1 is a version a first-time player finishes and enjoys.

## explored
- [o] Five game steps labelled 1 입문 · 2 쉬움 · 3 보통 · 4 어려움 · 5 방송 ← owner chose number + name; it does not collide with the bot names 아주 쉬움~아주 어려움
- [x] Numbers only (1단계~5단계) ← a step's meaning is not visible
- [x] Bot-style names ← confused with bot difficulty
- [o] Default step 3 for new rooms and practice ← owner
- [o] Games whose rules are the same at every step show "-" in place of the level control and cannot be set ← owner
- [o] Step 5 equals the broadcast values; steps 1–4 fill evenly below it, never above it ← owner
- [o] Raise difficulty with the puzzle's quality, not only its size: Loop Fence needs unique-solution boards with sparse clues and winding loops, Secret Code needs broadcast-style inequality and relational conditions ← the research found today's hardest level below the broadcast in Loop Fence, Cube Count, Equation Tower, Secret Code and Spot the Difference
- [o] Exile race cap by step: 15 minutes at steps 1–3, 30 at step 4, 60 at step 5 ← owner; the broadcast set no limit and the cast took long on Loop Fence
- [x] Keep 15 minutes at every step ← step 5 boards would rarely finish
- [x] No cap at step 5 ← an idle seat could keep the room open forever
- [o] Add steps to Piece Puzzle, Symmetry Puzzle, Equation Code and Color Link ← owner chose all four
- [o] Secret Code numbers equal the letter position (A=1 … Z=26) at every step ← owner; inferred from the three broadcast answers (AOQV=55, ANPW=54, CLMS=47) and the difference conditions, not seen on screen
- [o] Older API levels map easy→1, normal→3, hard→5; its random level draws one of the five ← recommended, not asked
- [o] Bot calibration (GAMES-20) re-measures `normal` bots at game step 3; at other steps a bot's solving time follows the puzzle's size ← recommended, not asked
- [x] Wireframes or prototypes ← the visible change is the "-" and five labels; owner went straight to documents

## shape
- flow: host picks a game → step control (1–5, preset 3) or "-" → the values of the step → play at that step
- Draft per game (step 1 → 5; step 5 = broadcast; owner approved the draft, numbers may move only to keep the steps in order after generator and bot measurement):
  - Loop Fence: 4×4 → 5×5 → 6×6 → 8×8 → 10×10 with zeros and sparse clues; every board has one solution and a winding loop
  - Cube Count: 3×3·2 layers·5–9 cubes → 4×4·3 → 5×5·4 → 7×7·6·70–120 → 10×10·10·300–400 (broadcast answer 360)
  - Count the Rectangles: 3×3 with 1–4 → 4×4 with half blank → 6×6 with 40% blank → 6×6 with 1–9 → an irregular board with holes, 1–9, negatives, many blanks and trap targets (0 or a very large count)
  - Memory Poker: 9 cards·30 s → 12·30 s → 16·30 s → 16·25 s → 16·20 s
  - Spot the Difference: 12 props·45 s → 16·60 s with turns → 24·90 s → 32·120 s with colour changes → a crowded scene of 40+ props·180 s with colour changes
  - Secret Code: 12 cards and one card shown → 18 cards with position clues → 26 cards (today's normal) → inequalities added → 5–6 broadcast-style conditions with inequalities and relations, no position clues
  - Divine Test: 3×3·10 min → 5×5 with 8 placed → 5×5 with only the 1 → 7×7 with 12 placed → 7×7 with only the 1, one hour
  - Equation Tower: goals 1 move → 1–2 → 2–3 → 3–4 → 3–6 moves away
  - Flags: 5 flags·2 s, 3 of 9 → 6·1.5 s, 3 of 12 → 8·1.2 s, 4 of 16 → 10·1 s, 5 of 25 → the same with look-alikes
  - Vault: straight 3 → hook 4 one way → hook 4 with flips → S 4 with flips → asymmetric 5 with flips (the broadcast is a woven 3D burr of 12 notched bars on a 6×6 lattice, so step 5 is the closest 2D form)
  - Piece Puzzle: 4 → 5 → 6 → 7 → 8 pieces
  - Symmetry Puzzle: blue only → blue and red → three colours of 3 pieces → three colours of 4 with an easier green → three colours of 4 with the jagged green
  - Equation Code: 5 → 6 → 7 → 8 → 9 cells
  - Color Link: 5×5 routes ≥4 → 5×5 ≥5 → 6×6 ≥5 → 6×6 ≥6 → 7×7 ≥6
  - Either Or: its Cube, Rectangles and Memory Poker stages play the room's step
  - "-": Heavy 13, Mystery Exchange, Russian Roulette, Gem Black Market, Piggy Bank, Auction Bingo, Wall Go 2, Hidden Word, Point Gomoku, HIT STAY, Gradation, Card Janggi; their challenge is the opponents, set by bot difficulty
- v1: the five steps, "-", every game above, step-based race caps, the Secret Code numbering / not: new games, bot level changes beyond re-measuring `normal`

## views
- -

## prototype
- -

## domains
- [o] GAMES-10: five steps, step 5 = broadcast, per-game step values and generator quality
- [o] GAMES-21: step labels, "-" for games without steps, older API mapping
- [o] GAMES-2: the picker's step control or "-" and default step 3
- [o] GAMES-16: race cap by step, Memory Poker observation by step, Secret Code numbering
- [o] GAMES-19: Symmetry Puzzle sets by step
- [o] GAMES-11 / GAMES-20: older-level compatibility and calibration at step 3
- [o] PLAY-9: 한 판 더 offers the five steps or "-"

## open
- -
