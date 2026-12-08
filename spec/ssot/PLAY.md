# PLAY Brain games
> r18 | A shared game lobby and an original spatial puzzle for family and friends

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
  - Tournament takes 2 to 16 players through days of one main match and one prison match in the reference order. Eliminated players wait in exile and one of them can return for the last day. Two finalists play a best-of-three final. `apps/server/src/modes` owns the day order, the cut sizes and the exile, hidden trial and alliance token rules.
    - The hidden trial takes one challenger a day. A tournament keeps no prize pool, so a passer earns the ten pieces whichever reward is chosen.
  - Practice is one person's room. It stays off the room list and admits nobody else. Any game can start in it, and computers fill the seats of a game that needs opponents.

- PLAY-8 [o] Show a rejected gameplay action's reason privately in a dismissible warning that stays visible while the player scrolls the board. Keep the player's draft available for correction.
  - Use the relevant rule or the next available action. Distinguish an outdated turn and a lost connection from a rejected move. Refresh an outdated turn without replaying the action.
  - Keep ordinary scoring feedback and intentional waits in their game views. Clear an action warning when the player retries, dismisses it, or leaves the match.

- PLAY-9 [o] A finished practice game offers 한 판 더 beside 다른 게임 연습하기. It starts the same game again at a game step chosen on the results screen, without going through the game picker. →!PLAY-7
  - The choice lists the five game steps and preselects the step just played. It shows the values of the chosen step as the game picker does. A game without steps shows "-" there and offers no choice. Choosing 한 판 더 starts the new game at once. →!GAMES-21
  - The new game keeps the progression variant just played, such as the Count the Rectangles exile match. Computers fill the seats as at any practice start, each keeping its own bot level or AI choice. The choice changes only the game step. →~GAMES-11 →~ADMIN-2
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
  - A reload or reconnect of the same tab takes its seat back at once, even while the server still holds that tab's earlier connection ← a dropped connection is not an open tab
  - A new tab resumes the device's seat only while no other open tab holds it; otherwise it enters as a new player ← one device can still seat several players
  - While a reload resumes a seat the app shows that it is reconnecting to the room, never the room list; a refused resume shows the room list with the reason
  - Leaving the room ends the resume
- PLAY-14 [o] A site update keeps the rooms in play. An open app keeps its current screen and loads the new version at its next screen change. →=ARCH-8
- PLAY-15 [o] An open app notices a silently dropped connection and reconnects, so views sent during the drop are not missed. →=ARCH-8
  - within 10 s while the tab is shown, and within 5 s after the tab is shown again or the network comes back
  - the reconnect shows the room's current view; a running game shows its connection warning until then

## flow
- New player → choose ID → choose a mode → room list → open or join a named lobby → host picks one game → play → results → same lobby
- Practice → pick a game → play → results → (한 판 더 at a chosen step → play | 다른 게임 연습하기 → pick a game)

## chg
- r18 261208 PLAY-9✎ 한 판 더 computers kept the room bot level → each computer seat keeps its own bot level or AI choice.
- r17 261208 PLAY-9✎ 한 판 더 offered the game difficulties of the picker → the five game steps, or "-" for a game without steps.
- r16 261208 PLAY-13✎ a held seat refused every resume → a reload or reconnect of the same tab takes its seat back from its earlier held connection; a resuming reload shows reconnecting, not the room list. PLAY-15+ notice a silently dropped connection within 10 s (5 s after the tab is shown or goes online) and reconnect.
- r15 261207 PLAY-13+ Resume the same room and seat on the same device after the tab closes. PLAY-14+ Keep rooms through a site update and reload open apps at the next screen change.
