# Shared match interface

Each server-only lane module exports a named `matches` object keyed by catalogue IDs. A match implements:

- `create({players, seed, difficulty, rounds, now, botDifficulty})` returning a mutable game. Each player has id, name, bot. Use deterministic randomSource from ../toolkit.mjs.
- `view(game, selfId, now)` returning the viewer-specific data below. Set title and phase; optional help, dueAt, boards, groups, entry, and results are for the current viewer. Conceal private values.
- `act(game, selfId, action, now)` returning true if legal and committed, false otherwise. Treat untrusted action values defensively. Keep game.phase and game.round or game.turn current to disallow stale submissions when the phase or turn changes. Simultaneous private choices must remain legal while other choices arrive.
- `advance(game, now)` processing timeouts and bot moves. Optional if no timed actions. `leave(game, selfId, now)` responding to a participant leaving midgame. Optional defaults to finishing the abandoned game with the remaining player(s) as winners.
- To finish, set `game.result = { scores, messages }` where scores maps player IDs to fractions from 0 to 1, and messages optionally maps player IDs to final feedback. Leave the final board accessible.

View data uses original play surfaces. Use distinct physical elements, progress and public history. Field types and coordinates belong to individual games.

- `boards: [{label, columns, style, cells:[{text,detail,tone,image,sprite,shape,action,drag,drop}]}]`. text/detail are strings or numbers. tone is a safe simple CSS class slug. image is an optional same-origin absolute asset path. Each action/drag/drop is an object. An action can be triggered by clicking a cell. A drag payload merged with the destination drop payload is sent as a move. Tapping a source and destination also works. Use an empty cell object for a noninteractive space.
- `groups: [{label, controls:[{label,detail,tone,action,disabled}]}]` supplies game-specific buttons and physical controls. Multiple groups and boards are allowed. Controls can also use drag and drop like board cells. A shape is a list of integer cell coordinates. Board styles represent the physical play surface, and a sprite is a numbered atlas frame.
- `entry: {label, placeholder, type, min, max, maxLength, action, field, submitLabel}` optionally supplies a single numeric or text control. The input value is assigned to the field on a copy of action. Use entries for genuine verbal guesses, bids and similar actions. Use board manipulation for pieces instead.
- Use specific action verbs and continuous board state. The client displays the same state after any polling update. Show instructions as needed. Avoid generic answer submission for placement and trading.
