# PLAY Brain games
> r15 | A shared game lobby and an original spatial puzzle for family and friends

## decisions
- PLAY-1 [o] Players observe a solid 3D cube assembly that turns continuously at a constant rate and enter the total number of cubes. Each round uses a newly generated assembly. Columns are filled down to the base.
- PLAY-2 [o] Cube Count plays one shared assembly at the difficulty the host chooses. It accepts whole-number guesses until the board closes. Award a fraction of one point based on the order of correct submissions. Earlier solves earn a larger fraction. A preset series started through the older API keeps its three, five or seven cube rounds.
- PLAY-3 [o] The entry flow asks for an ID, lists open rooms, and lets a player open or enter a named lobby. The host opens the game picker from the lobby, starts one game, and returns the same members to the same lobby after the result.
  - The room list shows the title, occupancy, and whether admission is open.
  - Admit up to sixteen players in the lobby. A game can start with the occupied seats when the count fits its broadcast field. A game that needs opponents requires two occupied seats. The host can add or remove individual computer seats in the lobby. Starting leaves vacant seats empty.
  - The default quiz flow reveals answers once everyone submits or the host reveals after submitting. Games with their own progression follow their catalogue decisions.
- PLAY-4 [o] Use the Korean wordmark 두뇌게임 for the prototype. Use the generated acrylic cube photograph as supporting art for the cube game selection.
- PLAY-5 [?] Further visual and interaction feedback after the room flow and gameplay are available.

- PLAY-6 [o] Use the cube game as a reference review example. →! ARCH-4
  - Reference: The Devil's Plan: Dead Again episode 1 at about 26:55 and the [day-one rule summary](https://d.namu.moe/w/데블스%20플랜%3A%20데드%20어게인/1일차#s-3.2.2) support entering the total cube count. The rules summary records a 20-second lockout after a wrong answer, ranks by the first correct submission, and ends the mini-game when 15 of the 16 players have answered correctly. That order serves as the tiebreaker for the rest of Either Or. The owner confirmed continuous rotation at constant speed.
  - Keep the original assemblies and 12-second revolution. Show each active player's solved status and order to everyone. Show an incorrect guess's feedback to its author and lock that player's input for 20 seconds. Close the board once every active player but one has solved it and rank the unsolved player last. A lone player closes it by solving. Then show the answer and run a shared three-second countdown. A preset series started through the older API keeps immediate retries and closes when every active player has solved. Advance to the next puzzle or the end of the game automatically. Preserve the inter-game results screen and piece reservation when another game follows. Leaving removes the player from the unsolved roster.
  - Acceptance: enter through a room, watch the same assembly rotate without input, submit a wrong guess, wait out the 20-second lock and retry on the same assembly. Use a second browser session to verify the first solver is visible, both see the countdown, and the next puzzle opens without clicking.

- PLAY-7 [o] Open a room in one of three modes: casual, tournament or practice.
  - Casual is the open lobby. The host picks one game at a time and earned pieces carry over to the next game. →~GAMES-6
  - Tournament takes 2 to 16 players through days of one main match and one prison match in the reference order. Eliminated players wait in exile and one of them can return for the last day. Two finalists play a best-of-three final. `games/tournament.mjs` owns the day order, the cut sizes and the exile, hidden trial and alliance token rules.
    - The hidden trial takes one challenger a day. A tournament keeps no prize pool, so a passer earns the ten pieces whichever reward is chosen.
  - Practice is one person's room. It stays off the room list and admits nobody else. Any game can start in it, and computers fill the seats of a game that needs opponents.

- PLAY-8 [o] Show a rejected gameplay action's reason privately in a dismissible warning that stays visible while the player scrolls the board. Keep the player's draft available for correction.
  - Use the relevant rule or the next available action. Distinguish an outdated turn and a lost connection from a rejected move. Refresh an outdated turn without replaying the action.
  - Keep ordinary scoring feedback and intentional waits in their game views. Clear an action warning when the player retries, dismisses it, or leaves the match.

- PLAY-9 [o] A finished practice game offers 한 판 더 beside 다른 게임 연습하기. It starts the same game again at a game difficulty chosen on the results screen, without going through the game picker. →!PLAY-7
  - The choice lists the game difficulties the game picker offers and preselects the level just played. It shows the values of the chosen level as the game picker does. Choosing 한 판 더 starts the new game at once. →!GAMES-21
  - The new game keeps the progression variant just played, such as the Count the Rectangles exile match. Computers fill the seats as at any practice start and keep the room bot level. The choice changes only the game difficulty. →~GAMES-11
  - The new game starts as a practice rematch does: fresh scores, the room starting pieces, and no reservations or bonuses. →=GAMES-6
  - Casual and tournament results keep their current actions.

- PLAY-10 [o] When a live table already shows the match score, keep that score on the table. Put the room's cumulative score in game information and on the results screen, explicitly labeled by scope. →!DESIGN-7
  - Match scores use the game's own units. Cumulative scores use the room's scoring units. Preserve the existing score placement for games that rely on the status line as their primary score display.

- PLAY-11 [o] In the final result sheet on a narrow screen, show the final standings first. Put round records, card and board summaries, and other details below the standings. →!DESIGN-7
  - Use the settled outcome for the match or series that finished, including its ties and marked departures. A single-player result leads with its completion outcome.

- PLAY-12 [o] Show the remaining time on a public turn to everyone viewing the match, including spectators. Count down from the turn deadline available to that viewer. →!DESIGN-7
  - On a narrow screen, give the public countdown the first position in the status strip immediately above the board. Use high-contrast, steady-width digits and reserve the strip's height across turn changes.
  - A personal retry lock or the deadline for a private step is visible only to the player it applies to. A viewer without access to a private step continues to see the public turn clock.
- PLAY-13 [o] A player who closes or reloads the tab returns to the same room and seat on the same device while the room exists, without entering the ID again.
  - A new tab resumes the device's seat only while no other open tab holds it; otherwise it enters as a new player ← one device can still seat several players
  - Leaving the room ends the resume
  - Applies from the cutover; the legacy site keeps its per-tab membership →~ARCH-1
- PLAY-14 [o] A site update keeps the rooms in play. An open app keeps its current screen and loads the new version at its next screen change. Applies from the cutover. →~ARCH-13

## flow
- New player → choose ID → choose a mode → room list → open or join a named lobby → host picks one game → play → results → same lobby
- Practice → pick a game → play → results → (한 판 더 at a chosen difficulty → play | 다른 게임 연습하기 → pick a game)

## chg
- r15 261207 PLAY-13+ Resume the same room and seat on the same device after the tab closes. PLAY-14+ Keep rooms through a site update and reload open apps at the next screen change.
- r14 261207 PLAY-12✎ Public countdown uses the ordinary status text → give it the first position and high-contrast digits above the board on narrow screens.
- r13 261207 PLAY-12+ Show the public turn countdown during other players' turns.
- r12 261207 PLAY-11+ Put the final standings at the top of the narrow-screen result sheet.
- r11 261207 PLAY-10+ Keep match scores on tables that already display them and show the labeled cumulative room score in game information and results.
- r10 261207 PLAY-9✎ The 한 판 더 choice lists the difficulties only → it also shows the values of the chosen level.
- r9 261206 PLAY-9+ Practice results offer 한 판 더 for the same game at a game difficulty chosen there.
- r8 261205 PLAY-8+ Private gameplay warnings and turn refresh.
- r7 261204 PLAY-7✎ Any number of trial attempts in a day → one challenger a day.
- r6 261204 PLAY-2✎ PLAY-3✎ PLAY-6✎ PLAY-7+ Host-chosen 3, 5 or 7 cube rounds → one board. Immediate retry until all solve → 20-second lock and closing at all but one. One-player starts for every game → two seats for games that need opponents. Add casual, tournament and practice modes.
- r5 261203 PLAY-3✎ Preselected series and automatic bot fills → persistent lobby and one game at a time with chosen bot seats.
- r4 261203 PLAY-2✎ PLAY-3✎ PLAY-6✎ One submission and host advance → retry until all solve, shared solve order and automatic countdown.
- r3 261203 Record the evidence, local decisions and acceptance for cube counting.
- r2 261203 Replace the immediate solo screen with room entry and change the puzzle to continuously rotating total-count assemblies.
- r1 261203 initial
