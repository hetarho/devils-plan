# ADMIN Admin mode
> r1 | An owner-only admin mode that can seat AI decision models as Wall Go computer players

## decisions
- ADMIN-1 [o] The ID screen has an admin mode switch. Entering the owner's admin password there makes that browser an admin. →~PLAY-3 →!ARCH-14
  - The switch stays folded under the ID form; opening it shows the password field and its confirm button.
  - A wrong password shows a short notice. Repeated failures make the next attempt wait.
  - Admin status stays with the browser's player identity across reloads and closed tabs until the player turns admin mode off on the same screen.
  - The server decides admin status and refuses every admin-only request from a connection that is not admin ← hiding a control is not a guard
  - The password value never appears in the spec, the code, the logs or the web bundle.
- ADMIN-2 [o] An admin host can give a Wall Go computer seat an AI player, beside the five bot levels. →!GAMES-11 →~GAMES-14
  | value | label | OpenRouter model |
  |---|---|---|
  | `ai-jev` | AI · Jev 1.14 | `typesafe/jev-1.14` |
  | `ai-pplx` | AI · Perplexity Decider | `perplexity/pplx-decider-v1.2` |
  | `ai-liquid` | AI · Liquid d1.3-ultra | `liquid/d1.3-ultra` |
  - The table order is the menu order; Jev 1.14 comes first as the recommended choice.
  - Each bot seat holds its own choice, so AI players can face each other. Choosing a bot level or the room default replaces the seat's AI choice.
  - Lobby: the AI choices appear in a bot seat's level menu for an admin host only. The room default stays one of the five levels.
  - Practice: the AI choices appear beside the computer level only while Wall Go is selected; the choice fills the computer seats of that game.
  - The server refuses an AI choice from a connection that is not admin, and refuses to start any game other than Wall Go while a seat holds an AI choice, naming the reason.
  - Every viewer sees an AI seat by its name and its AI label. The choice is kept when the group returns to the lobby.
  - An AI player is a separate kind of computer player: it sits outside the order of the five levels and outside the GAMES-20 calibration. →~GAMES-20
- ADMIN-3 [o] On its turn an AI seat asks its model through the OpenRouter decision API and plays the legal move given the highest probability, through the same action path as a person. →!GAMES-14 →!ARCH-14
  - It sends only what its own seat may see: a rules summary, the board, and the legal moves of that moment.
  - Placement offers each open cell with each pawn kind still allowed. A turn offers each move together with each wall its destination allows, so one answer decides both.
  - The game turn limit still applies to an AI seat.
- ADMIN-4 [o] An AI turn never stalls the game. Without the key, on a failed or illegal answer, or after 10 s, that turn plays the built-in `expert` bot's move.
  - Admins in the room see a short notice for each such turn: `AI 키 없음 — 기본 봇으로 둠` without the key, `AI 응답 실패 — 기본 봇으로 둠` otherwise. Other players see no notice.
  - The server keeps serving every room without the key; only AI turns fall back.
- ADMIN-5 [o] No AI player in any game other than Wall Go, no AI benchmark or calibration report, and no admin tool beyond the AI seat choice.

## flow
- Admin mode: ID screen → admin mode → password → admin(→ turn off → player) | wrong password → notice
- AI seat: admin host → bot seat menu → AI choice → start Wall Go → AI turn → decision API → move(| fallback `expert` move + admin notice)

## constraints
- The admin password, the admin token secret and the OpenRouter key never reach a web client, a log line or the repository in plaintext. →!ARCH-14
- Tests and CI never call the real decision API. →!ARCH-14

## chg
- r1 261208 initial
