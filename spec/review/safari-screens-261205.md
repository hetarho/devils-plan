# REVIEW safari-screens-261205
> st:converted@261205 | scope:all | at:e6a67ac | base:ARCH@4

## summary
- Screens that go blank or vanish in Safari come from failures the client never recovers from, not from a missing engine feature: current WebKit lays out every measured screen the same as Chromium.
- A state is marked drawn before it is drawn, a failed draw is reported as a lost connection, and a tab that outlives a deploy mixes old and new modules. Each leaves an empty screen until the player reloads by hand.
- Phone gaps: kept scroll offset between screens, focus zoom, cancelled drags, double-tap zoom, sticky hover.

## findings
- F1 [o] P1 public/app.js:711–734: bug: a room state counts as drawn before it is drawn, and public/app.js:1157–1172 reports a failed draw as a lost connection ← one exception leaves an empty tournament or game screen that no later poll redraws. →T051
- F2 [o] P1 public/app.js:116–136: bug: a screen switch keeps the last scroll offset, focuses a heading that may not exist, and closes only the game-info sheet ← on a phone the next screen opens mid-page, and an open rules sheet leaves the next screen inert. →T051
- F3 [o] P1 public/app.js:161–166: bug: a 403 or 404 whose body is not the server's JSON erases the player's seat at public/app.js:1161–1165 ← an error page from anything in front of the API removes a player from a started game for good. →T052
- F4 [o] P2 public/app.js:1183–1187: a tab returning from the background waits for the next timer and keeps countdowns on a stale clock, and a hidden room list keeps polling ← iOS suspends tabs, so the returning player sees a stale screen for up to 7 s. →T052
- F5 [o] P1 public/app.js:25–34: a view module that fails to load, or a state that fails to draw twice, has no recovery ← a tab that outlives a deploy mixes old and new modules and stays broken until the player reloads by hand. →T052
- F6 [o] P2 public/index.html:5: iPhone Safari zooms the page when the 12px seat-difficulty select or a 14px settings field takes focus, and stays zoomed ← the next screen shows a zoomed, panned region. →T053
- F7 [o] P2 public/index.html:21: every screen is hidden until the whole module graph evaluates, with no failure surface ← a failed module request leaves only the top bar. →T053
- F8 [o] P2 public/match-view.js:588–607: bug: the match view records a view as drawn before building it ← a throw mid-draw leaves an empty table that the same view never redraws. →T054
- F9 [o] P2 public/match-view.js:815: the cube board's WebGL renderer is never disposed because public/board.js:160–170 exposes only set and clear ← each match with a cube keeps a context, an environment map and a shadow map; Safari caps live contexts and iOS reloads a tab under memory pressure. →T054
- F10 [o] P2 public/match.css:37: draggable pieces lack `-webkit-user-select` and `-webkit-touch-callout`, and game tables lack `touch-action: manipulation` ← a held press on iOS opens the loupe or callout and cancels the drag, and a quick second tap zooms a page that cannot scroll. →T055
- F11 [o] P3 public/match-view.js:700: hover looks apply on touch and number entries open the full keyboard ← a tapped control stays lit, and typing a number takes an extra step. →T055
- F12 [o] P3 public/effects.css:10: the effects canvas is styled 100vh but drawn at innerHeight, and public/effects.js:40–47 reallocates it on every resize ← bursts land low while Safari's toolbar shows. →T053
- F13 [o] P2 server.mjs:674–677: a response that fails after its headers, an unhandled rejection and SIGTERM have no last-resort handling ← a second writeHead exits Node and every room in memory is lost. →T056
- F14 [x] P2 public/play.css:257: picture tables under zoom rely on `cqh` being scaled by zoom ← measured equal in WebKit and Chromium.
- F15 [x] P3 public/tabletop.css:124–197: Gomoku and Wall Go rows rely on an aspect-ratio height ← measured equal in WebKit and Chromium.
- F16 [?] P2 public/play.css:3–348: the play shell height and the match table row depend on `:has()` being re-evaluated when `hidden` flips ← not reproduced in current WebKit; open until an older Safari engine is measured.
- F17 [x] P3 public/app.js:149–160: `AbortSignal.timeout`, `.at()` and `findLast` have no fallback before Safari 16 ← ARCH-2 supports current Safari.
- F18 [?] P1 server.mjs:674–677: no build identity reaches the client, so a tab cannot tell it is out of date before something breaks ← needs a new response header and an automatic reload on the room list; owner decision.
- F19 [?] P1 .github/workflows/deploy.yml: every code push to main rolls out the API and drops every room in memory ← ARCH-1 keeps rooms in process memory; changing it or gating rollouts is an owner decision.
- F20 [?] P2 public/app.js:79–891: request, membership, poll and dedupe logic is interleaved with rendering and has no automated test ← a DOM-free sync module would let `npm test` pin F1, F3 and F4; left for a later cycle because it rewrites a file every session edits.
- F21 [?] P3 server.mjs:340–890: roulette, gomoku, wall and heavy each repeat in nine if-chains, and a game's facts are spread over seven places ← adding a game touches many files; left for a later cycle.
- F22 [o] P3 public/effects.css:145–146: hover looks in the shared styles (also effects.css 103–113, design-system.css 90–103, style.css 83 and 504, play.css 107) apply on touch ← a tapped match control or primary button stays lit or lifted on a phone; found by the independent review of T055. →T057
- F23 [o] P3 public/match-view.js:535–540: a redraw the match view starts itself, after a drag ends or the window changes size, is not retried when it throws, and `cubeShown` is set before the cube is ← the app has already counted that state as drawn; found by the independent review of T054. →T058
- F24 [o] P3 server.mjs:684–688: a failure after the headers is dropped without a log and destroys a response that had already ended, and the stop test waits without a limit ← a regression would hang `npm test` and CI; found by the independent review of T056. →T059

## notes
- The owner called gusta-self-improve on 261205 for Safari screens that do not appear or vanish (example: blank right after a tournament starts), then stability and extensibility refactors, phone first, landing and deploying on main. Session safari, base e6a67ac. Budget: this run, one problem area at a time; the owner's account usage cannot be read from this session.
- Evidence came from three read-only scouts (shell and tournament entry; game views; connection, server and deploy) and was checked against the quoted lines before adoption.
- Measured 261205 with Playwright WebKit 26 and Chromium, phone viewport 390×700 and iPhone 13 profile:
  - Tournament start and the first match draw in WebKit with no console error; DOM and screenshots match Chromium.
  - After pressing 토너먼트 시작 at the bottom of a four-seat lobby the tournament screen opens at the lobby's scroll offset, under the banner (F2).
  - Stage, zoom, min-height and first-cell boxes are identical in both engines for 경매 빙고, 보석 암시장, 무거운 13 (zoom .92), 러시안 룰렛, 포인트 오목, 벽바둑 2, 히든 워드 and 카드 장기 (F14, F15 rejected; F16 open).
- Real Safari could not be driven: remote automation is off on this Mac. iOS-only behaviour (focus zoom, loupe, callout, tab suspension, memory reloads) is inferred from the code and stays to be observed on a device after landing.
- Adoption keeps behaviour: no rule, payload, API or stored value changes. F5 adds one guarded automatic reload on a failure path that otherwise needs a manual reload; F7 adds a notice shown only when the page fails to start. Both use existing visual primitives.
- 201 commits reached main in the three days before this review, and each code push is a deploy (F19). That churn is the likely trigger for F1, F5 and vanished rooms during play.
