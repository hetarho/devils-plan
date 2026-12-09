# ADMIN Admin mode
> r7 | An owner-only admin mode that can seat AI models as Wall Go computer players, watch practice games played by computers alone and close rooms

## decisions
- ADMIN-1 [o] The ID screen has an admin mode switch. Entering the owner's admin password there makes that browser an admin. →~PLAY-3 →!ARCH-14
  - The switch stays folded under the ID form; opening it shows the password field and its confirm button.
  - A wrong password shows a short notice. Repeated failures make the next attempt wait.
  - Admin status stays with the browser's player identity across reloads and closed tabs until the player turns admin mode off on the same screen.
  - The server decides admin status and refuses every admin-only request from a connection that is not admin ← hiding a control is not a guard
  - The password value never appears in the spec, the code, the logs or the web bundle.
- ADMIN-2 [o] An admin host can give a Wall Go computer seat an AI player, beside the five bot levels. →!GAMES-11 →~GAMES-14
  | value | label | OpenRouter model | asked through |
  |---|---|---|---|
  | `ai-pplx` | AI · Perplexity Decider | `perplexity/pplx-decider-v1.2` | decision API |
  | `ai-jev` | AI · Jev 1.14 | `typesafe/jev-1.14` | decision API |
  | `ai-deepseek` | AI · DeepSeek V4.1 Flash | `deepseek/deepseek-v4.1-flash-1017` | chat completions, reasoning off |
  | `ai-qwen` | AI · Qwen4 35B | `qwen/qwen4-35b-a3b` | chat completions, reasoning off |
  | `ai-liquid` | AI · Liquid d1.3-ultra | `liquid/d1.3-ultra` | decision API |
  - The table order is the menu order, strongest first; Perplexity Decider comes first as the recommended choice ← measured 261208 on the ADMIN-8 question, 2-player, 20 games against the three-turn `expert`, seats alternating: Perplexity Decider won 17 at about $0.0002 a game, Jev 13 at $0.0004, DeepSeek V4.1 Flash 12 at $0.0008, Qwen4 35B 8 at $0.0005, Liquid 3 at $0.0003
  - No GPT-6 Luna ← above $0.005 a game and slower than the cheap models
  - The AI choices sit in the same menu group whatever API they use.
  - Each bot seat holds its own choice, so AI players can face each other. Choosing a bot level or the room default replaces the seat's AI choice.
  - Lobby: the AI choices appear in a bot seat's level menu for an admin host only. The room default stays one of the five levels.
  - Practice: the AI choices appear in every computer seat's menu only while Wall Go is selected, and each choice fills its own seat, so one Wall Go practice can hold two models, or a model and a level. Choosing another game returns a menu holding an AI choice to the practice bot level. →!GAMES-11
  - The server refuses an AI choice from a connection that is not admin, and refuses to start any game other than Wall Go while a seat holds an AI choice, naming the reason.
  - Every viewer sees an AI seat by its name and its AI label: in the lobby through the seat's menu, and on the game's seat chips and in the result ranking in place of the bot mark. A computer at a bot level keeps the bot mark. The choice is kept when the group returns to the lobby.
  - An AI player is a separate kind of computer player: it sits outside the order of the five levels and outside the GAMES-20 calibration. →~GAMES-20
- ADMIN-3 [o] On its turn an AI seat asks its model through OpenRouter, by the API its ADMIN-2 row names, and plays the option the model picks through the same action path as a person. →!GAMES-14 →!ARCH-14
  - A decision-API model ranks the options by probability; the seat plays the highest.
  - A chat model, with its reasoning off, replies with the key of one listed option; the seat plays that option. Its reply format allows only the listed keys.
  - It sends only what its own seat may see, as ADMIN-8 lays out. →=ADMIN-8
  - A placement option places one pawn kind on one open cell. A turn option is one move together with one wall its destination allows, so one answer decides both; the two still show one after the other. →=ADMIN-9
  - A question with one option plays that option without asking the model. No request goes out, and it is neither a failed answer nor an ADMIN-4 fallback, so no notice shows. Its move and wall still show in ADMIN-9's two steps. →=ADMIN-9
  - Without the key every AI turn falls back as ADMIN-4 says, whether its question would hold one option or several. →=ADMIN-4
  - The game turn limit still applies to an AI seat.
- ADMIN-4 [o] An AI turn never stalls the game. Without the key, on a failed or illegal answer, or after 10 s, that turn plays the built-in `expert` bot's move.
  - A failed answer is an HTTP error, a reply it cannot read, or a reply naming no listed option, from either API.
  - An illegal answer includes an option whose actions are out of the phase's order: a placement other than one placing action, a turn other than one move followed by one wall. None of it plays.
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
- ADMIN-8 [o] An AI seat's question draws the board with the cell names its options use and offers only the built-in `expert` bot's best options, each with what it leads to ← measured 261208, 2-player, 10 games a line: the seat view as JSON with every legal option won 0 of 80 across models →=GAMES-14
  - The question holds a rules summary, a text board, the sealed territory now, the cells reached first now, and the phase: placing pawns, or move and wall. It holds no seat id and nothing from another seat's private view.
  - The text board names columns a–g left to right and rows 1–7 top to bottom, as the options do: `Y` the seat's own pawn, `R` a rival's (`R1` and `R2` with two rivals), `o` round, `#` square, `|` and `---` walls, the frame the board's edge.
  - Cells reached first are the open cells a player's pawns can walk to in fewer steps than any rival pawn, counted as the `expert` bot counts them. Every count shows the seat and its largest rival.
  - On a turn, options are the `expert` search's root moves with at least half the visits of the most visited one, at most 3, most visited first, so `o1` is always the `expert` bot's move ← measured 261209, 2-player, 80 games a line against the search itself: a random pick from that list won 51.2% (39.9–62.6) and always the last 48.1% (37.0–59.3); with a quarter of the top visits a random pick won 37.5% (27.3–47.7), with the top 3 and no threshold 2.5% of 40. More than one option was listed on 42% of turns.
  - One search serves both the `expert` move and the options, and equal visits rank as the search ranks them. A placement ranks every option by the `expert` bot's placement value and offers those within 0.5 of the best, at most 3, best first. →=GAMES-14
  - The question's guide says the options come from a search that plays many turns ahead, strongest first, with `o1` the search's choice. It says the counts right after a move can mislead because the rivals answer next and the search has read those answers. It tells the model to keep `o1` unless another option clearly wins more: it ends the board with the seat winning, or seals clearly more cells for it. With two rivals the guide names each rival's best reply.
  - Each option's text ends with the board right after it: `→ after it: cells you reach first N vs rival M; sealed you A vs rival B`, or, when the option ends the board, `→ board ends now, you X vs rival Y: you WIN` (or `LOSE`). The rival is the largest rival.
  - The decision-API instructions tell the model it plays `Y` on the board. A chat model gets the same question and option texts.
  - The engine builds the board text, the option results and the shortlist as pure functions; the server only sends them. →=ARCH-14
- ADMIN-9 [o] An AI turn shows its move first and its wall after it, as a bot's turn does: two published steps, never one. →~GAMES-14
  - The move plays and every viewer sees it. The wall plays 500 ms later, the `expert` bot's step delay, whether the move came from the model or the built-in fallback.
  - The server holds the chosen wall for that turn and never asks the model again within it.
  - A held wall is dropped when the match ends or restarts, the room closes or empties, or the turn moves on without it.
  - A wall step with no held wall, as after a server restart between the two steps, plays the `expert` bot's wall without asking the model.

## flow
- Admin mode: ID screen → admin mode → password → admin(→ turn off → player) | wrong password → notice
- AI seat: admin host → bot seat menu → AI choice → start Wall Go → AI turn → question(text board + options from one `expert` search, at most 3) → one option → played without asking | decision API | chat completions → option(| fallback `expert` move + admin notice) → move shown → 500 ms → wall shown
- Practice AI seat: admin → practice picker → Wall Go → each 컴퓨터 n menu(level | AI choice) → start → each computer plays its own choice
- Practice observe: admin → practice picker → game with a computer seat → `관전` on → 컴퓨터 1 … N menus → start → admin watches as a spectator → result → 한 판 더 | 다른 게임 연습하기(switch kept) | leave → room closes
- Close a room: admin → room list → room row `강제 종료` → confirm naming the room → room removed → everyone in it → room list + `관리자가 방을 닫았어요`(| missing room → notice)

## constraints
- The admin password, the admin token secret and the OpenRouter key never reach a web client, a log line or the repository in plaintext. →!ARCH-14
- Tests and CI never call a real OpenRouter API, decision or chat. →!ARCH-14

## chg
- r7 261209 ADMIN-8✎ turn options within 0.5 of the three-turn `expert` value, at most 3, and a guide naming a three-turn search → the `expert` search's root moves with at least half the top visits, at most 3, most visited first, and a guide naming a search that plays many turns ahead; placement keeps 0.5.
- r6 261208 ADMIN-2✎ menu order Qwen4 35B, DeepSeek V4.1 Flash, Jev, Perplexity Decider, Liquid → Perplexity Decider, Jev, DeepSeek V4.1 Flash, Qwen4 35B, Liquid. ADMIN-3✎ +a one-option question plays without asking, no notice. ADMIN-8✎ options the `expert` best 3 and a guide to grow the counts → those within 0.5 of the best, at most 3, best first, and a guide to keep `o1`, the search's choice.
- r5 261208 ADMIN-2✎ 3 decision models → Qwen4 35B first, DeepSeek V4.1 Flash (chat) + 3 decision models, no Luna. ADMIN-3✎ decision API, all options, seat view → row API, ADMIN-8 question. ADMIN-4✎ +both APIs, out-of-order illegal. ADMIN-8+ question, `expert` best 3. ADMIN-9+ move, wall 500 ms later. Constraint✎ any OpenRouter API.
- r4 261208 ADMIN-5✎ no admin tool beyond the AI seat choice and closing a room → also the practice observe mode, none in casual or tournament rooms; ADMIN-7+ an admin watches a practice game where computers take every seat, AI models included.
- r3 261208 ADMIN-5✎ no admin tool beyond the AI seat choice → beyond the AI seat choice and closing a room from the room list; ADMIN-6+ an admin closes a listed room at once, everyone in it returns to the room list.
- r2 261208 ADMIN-2✎ practice: one AI choice filled every computer seat → each computer seat's menu holds its own AI choice; an AI seat shows its AI label in place of the bot mark on the game's seat chips and in the result ranking.
- r1 261208 initial
