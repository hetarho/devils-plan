# PLAY Brain games
> r5 | A shared game lobby and an original spatial puzzle for family and friends

## decisions
- PLAY-1 [o] Players observe a solid 3D cube assembly that turns continuously at a constant rate and enter the total number of cubes. Each round uses a newly generated assembly. Columns are filled down to the base.
- PLAY-2 [o] The room host selects three, five, or seven rounds and a difficulty. Cube rounds accept whole-number guesses until each player is correct. Award a fraction of one point based on the order of correct submissions. Earlier solves earn a larger fraction.
- PLAY-3 [o] The entry flow asks for an ID, shows a live room list, then offers room creation with game settings or entry to a waiting room. The host starts the game from the room lobby.
  - The room list shows the title, occupancy, and whether admission is open.
  - Admit up to the room capacity, bounded by the selected games’ broadcast fields. A series uses the smallest field among its selected games. The host can start with the occupied seats, including one player for practice. The host can add or remove individual computer seats in the lobby. Starting leaves vacant seats empty.
  - The default quiz flow reveals answers once everyone submits or the host reveals after submitting. Games with their own progression follow their catalogue decisions.
- PLAY-4 [o] Use the Korean wordmark 두뇌게임 for the prototype. Use the generated acrylic cube photograph as supporting art for the cube game selection.
- PLAY-5 [?] Further visual and interaction feedback after the room flow and gameplay are available.

- PLAY-6 [o] Use the cube game as a reference review example. →! ARCH-4
  - Reference: The Devil's Plan: Dead Again episode 1 at about 26:55 and the [day-one rule summary](https://d.namu.moe/w/데블스%20플랜%3A%20데드%20어게인/1일차#s-3.2.2) support entering the total cube count. The rules summary records a 20-second lockout after a wrong answer, ranks by the first correct submission, and ends the mini-game when 15 of the 16 players have answered correctly. That order serves as the tiebreaker for the rest of Either Or. The owner confirmed continuous rotation at constant speed.
  - Keep the original assemblies and 12-second revolution. Show each active player's solved status and order to everyone. Show an incorrect guess's feedback to its author and keep the input open immediately. After all active players solve, show the answer and run a shared three-second countdown. Advance to the next puzzle or the end of the game automatically. Preserve the inter-game results screen and piece reservation when another game follows. Leaving removes the player from the unsolved roster.
  - Acceptance: enter through a room, watch the same assembly rotate without input, submit a wrong guess and retry on the same assembly. Use a second browser session to verify the first solver is visible, both see the countdown, and the next puzzle opens without clicking.

## flow
- New player → choose ID → room list → create room and choose game settings or join room → waiting room → host starts → play → results

## chg
- r5 261203 PLAY-3✎ Six-seat maximum and automatic fill option → catalogue-based limits and individually managed lobby seats.
- r4 261203 PLAY-2✎ PLAY-3✎ PLAY-6✎ One submission and host advance → retry until all solve, shared solve order and automatic countdown.
- r3 261203 Record the evidence, local decisions and acceptance for cube counting.
- r2 261203 Replace the immediate solo screen with room entry and change the puzzle to continuously rotating total-count assemblies.
- r1 261203 initial
