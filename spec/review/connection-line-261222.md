# REVIEW connection-line-261222
> st:converted@261222 | scope:apps/web/src/App.tsx apps/web/src/styles | at:ebeb0d3 | base:ARCH@19

## summary
Show a lost connection on the room list and in the lobby with a wordless line, so the page does not look live while it is stale.

## findings
- F1 [o] P3 apps/web/src/App.tsx:68: `main.shell` carries `data-connection` with the socket's status, and no sheet or test reads it; only a game shows a lost connection, in its warning (play/PlayRoom.tsx:147) ← during a deploy or a network drop the room list and the lobby look live while their lists are stale, and the player learns of it only from an error notice after pressing something (Lobby.tsx:20 and 44, Rooms.tsx:27 and 90); PLAY-15 asks only for the in-game warning, so this is polish, not a broken rule →T519

## notes
- Yammy run dsnui5h3 (second code lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: a sign of a lost connection outside a game.
- A read-only scout reported the finding; the coordinator read the lines it names. What a device or a screen shows is inferred: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one new sheet and its import; a new visible element, which the owner accepts or refuses by choosing this candidate. Kept: the game warning and its dismissal, every notice text, the socket and the store, the markup, and every existing CSS line. Allow 20 minutes. Checks are in T519. The owner compares at selection: on the room list and in a lobby, cut the network for five seconds and restore it, in the default and terminal themes; a normal page load must not show the line.
