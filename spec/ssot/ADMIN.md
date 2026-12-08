# ADMIN Admin mode
> r4 | An owner-only admin mode that can seat AI decision models as Wall Go computer players, watch practice games played by computers alone and close rooms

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
  - Practice: the AI choices appear in every computer seat's menu only while Wall Go is selected, and each choice fills its own seat, so one Wall Go practice can hold two models, or a model and a level. Choosing another game returns a menu holding an AI choice to the practice bot level. →!GAMES-11
  - The server refuses an AI choice from a connection that is not admin, and refuses to start any game other than Wall Go while a seat holds an AI choice, naming the reason.
  - Every viewer sees an AI seat by its name and its AI label: in the lobby through the seat's menu, and on the game's seat chips and in the result ranking in place of the bot mark. A computer at a bot level keeps the bot mark. The choice is kept when the group returns to the lobby.
  - An AI player is a separate kind of computer player: it sits outside the order of the five levels and outside the GAMES-20 calibration. →~GAMES-20
- ADMIN-3 [o] On its turn an AI seat asks its model through the OpenRouter decision API and plays the legal move given the highest probability, through the same action path as a person. →!GAMES-14 →!ARCH-14
  - It sends only what its own seat may see: a rules summary, the board, and the legal moves of that moment.
  - Placement offers each open cell with each pawn kind still allowed. A turn offers each move together with each wall its destination allows, so one answer decides both.
  - The game turn limit still applies to an AI seat.
- ADMIN-4 [o] An AI turn never stalls the game. Without the key, on a failed or illegal answer, or after 10 s, that turn plays the built-in `expert` bot's move.
  - Admins in the room see a short notice for each such turn: `AI 키 없음 — 기본 봇으로 둠` without the key, `AI 응답 실패 — 기본 봇으로 둠` otherwise. Other players see no notice.
  - The server keeps serving every room without the key; only AI turns fall back.
- ADMIN-5 [o] No AI player in any game other than Wall Go, no AI benchmark or calibration report, and no admin tool beyond the AI seat choice, the practice observe mode and closing a room from the room list.
  - No closing a practice room, no removing or banning a player, and no deleting records.
  - No observe mode in casual or tournament rooms, which keep their spectating as it is, and no speed control or pause in an observed game.
- ADMIN-6 [o] An admin can close any room the room list shows, waiting or in a game, at once. →~PLAY-3 →~PLAY-7 →!ARCH-8
  - Only an admin sees a `강제 종료` control on each room row. It asks once more, naming the room, before it closes the room. The row keeps its one-line height and the list keeps its one scroll, from a phone to a wide window. →!DESIGN-7
  - The server refuses a close request from a connection that is not admin. A room that no longer exists, or that the list does not show, gets a short notice.
  - Closing removes the room from the list at once. Everyone in it, playing or watching, returns to the room list with the notice `관리자가 방을 닫았어요`.
  - A game in progress ends without a result: its scores and ranking are never recorded. Records kept outside the room stay. →~ARCH-9
  - The closed room's seat tokens and invite links never enter it again; they get the existing missing-room notice. →=PLAY-13
  - The server log names only the closed room's code, never a password or a token. →!ARCH-14
- ADMIN-7 [o] In practice, an admin can turn on observe mode: computers take every seat of the game, the admin's own seat included, and the admin watches without playing. →!PLAY-7 →!GAMES-11
  - The practice picker's game setup shows an admin a `관전` on/off switch beside the computer menus, for every game that seats a computer in practice. A game without a computer seat shows no switch and starts as a solo practice. Other players never see the switch.
  - On, the computer menus grow by one to the game's practice seat count, `컴퓨터 1` … `컴퓨터 N`, three in Wall Go. Off, they are the usual N-1. Each menu offers what it does without observe mode, so a Wall Go table can hold three AI models. →=ADMIN-2
  - The switch and the menus fit the setup in place: no new scroll area, and the start button stays in view from a phone to a wide window. →!DESIGN-7
  - The admin stays in the room without a seat and watches through the spectator view, with its badge and the public turn clock. Every computer acts through the same action path as a person, at its usual pace. →=PLAY-12
  - The finished game shows the practice result screen. 한 판 더 and 다른 게임 연습하기 keep the switch and each seat's choice. →~PLAY-9
  - An observed game enters no person's record, statistics or GAMES-20 calibration, and the admin earns no pieces or score from it. →~GAMES-20 →~ARCH-9
  - Leaving the room ends it as any practice room left without a person: the game stops, no computer or AI turn runs after it, and the room closes.
  - The server refuses an observe start from a connection that is not admin, and for a game without a computer seat, naming the reason. The AI choice checks of ADMIN-2 and the fallback of ADMIN-4 stay as they are. →=ADMIN-4

## flow
- Admin mode: ID screen → admin mode → password → admin(→ turn off → player) | wrong password → notice
- AI seat: admin host → bot seat menu → AI choice → start Wall Go → AI turn → decision API → move(| fallback `expert` move + admin notice)
- Practice AI seat: admin → practice picker → Wall Go → each 컴퓨터 n menu(level | AI choice) → start → each computer plays its own choice
- Practice observe: admin → practice picker → game with a computer seat → `관전` on → 컴퓨터 1 … N menus → start → admin watches as a spectator → result → 한 판 더 | 다른 게임 연습하기(switch kept) | leave → room closes
- Close a room: admin → room list → room row `강제 종료` → confirm naming the room → room removed → everyone in it → room list + `관리자가 방을 닫았어요`(| missing room → notice)

## constraints
- The admin password, the admin token secret and the OpenRouter key never reach a web client, a log line or the repository in plaintext. →!ARCH-14
- Tests and CI never call the real decision API. →!ARCH-14

## chg
- r4 261208 ADMIN-5✎ no admin tool beyond the AI seat choice and closing a room → also the practice observe mode, none in casual or tournament rooms; ADMIN-7+ an admin watches a practice game where computers take every seat, AI models included.
- r3 261208 ADMIN-5✎ no admin tool beyond the AI seat choice → beyond the AI seat choice and closing a room from the room list; ADMIN-6+ an admin closes a listed room at once, everyone in it returns to the room list.
- r2 261208 ADMIN-2✎ practice: one AI choice filled every computer seat → each computer seat's menu holds its own AI choice; an AI seat shows its AI label in place of the bot mark on the game's seat chips and in the result ranking.
- r1 261208 initial
