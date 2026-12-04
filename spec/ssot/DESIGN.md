# DESIGN Textured game UI
> r5 | Shared tokens, decorative assets, and game presentation

## decisions
- DESIGN-1 [o] Use a locally hosted 650-weight WOFF2 instance of the Hahmlet Korean serif for headings, the wordmark and prominent results. Use a Korean-capable system UI sans for descriptive copy, input controls and metadata.
  - Upstream font is provided by [Hypertype](https://github.com/hyper-type/hahmlet) under [SIL Open Font License 1.1](https://github.com/google/fonts/blob/main/ofl/hahmlet/OFL.txt). Include the license with the font.
- DESIGN-2 [o] Use a dark charcoal textile or paper texture for large surfaces, with legible ivory content and warm light on the borders. Use semantic colors for focus, status, and feedback.
- DESIGN-3 [o] Reuse one lightweight decorative frame texture, drawn with nine-slice CSS border-image. Reuse spacing, typography and surface tokens across the ID screen, room list, settings, lobby, and game.
  - The frame corners retain their geometry across widths. CSS controls spacing and layout. Surface and frame images provide most of the visual texture.
- DESIGN-4 [o] Present the cube assembly as a lit 3D object with softly beveled blocks, readable seams, and a contact shadow. Keep automatic rotation even and preserve the exact puzzle count and visibility. →! PLAY-1
  - The lighter cube faces and readable seams stay distinct against the darker game background. A browser without WebGL can still show the same rotating assembly.
  - The cube stage inside Either Or shows this same turning assembly, not a table of layers.
- DESIGN-5 [o] Match Card Janggi to the Wall Go table with alternating sand-colored squares, matte red and blue pieces and a dark neutral table. Mark the royal with 王 and distinguish smaller pieces by shape. Keep both home squares visible.
  - Make the movement diagram the focal point of each card, with its Korean name and movement instructions on the face. Show the same diagram in private and public play.
  - Highlight every legal card destination during selection or drag, including occupied slots. Keep the board and seats stationary while editing cards. Show legal squares for the selected piece and distinguish captures from empty destinations.
- DESIGN-6 [o] Use color-coded shape stamps on the primary cards in Secret Code and distinct printed suits, patterned backs and placement markers in Memory Poker. Keep shapes distinct when their colors are removed and provide accessible names for interactive components.
- DESIGN-7 [o] A game screen fills the viewport like a game and never scrolls the page, at desktop and phone sizes alike. Every game uses this one play shell.
  - The title, origin and settings share one compact row above the table. On a small screen the site bar gives way and only its sound switch stays, at the end of that row.
  - Every table has three zones. The table itself scales to the room it gets. My own actions are docked along its far edge: beside it on a wide stage, under it on a tall one. Standings, records and rules are things to consult and go to the status panel.
  - The board panel and the status panel sit side by side on a wide screen. On a narrow screen the status panel is one line under the table, and standings, records and rules open from it as a sheet over the table.
  - Long rules fold to two lines on a small screen and open on request.
  - A panel scrolls inside itself only when its content still cannot fit.
  - Lists that grow without bound, such as catalogues and room lists, keep ordinary page scrolling.

## chg
- r5 261204 DESIGN-4✎ DESIGN-7+ Layer tables for the Either Or cube stage → the turning assembly. Page-length game screens → one play shell that fits the viewport: a scaling table, docked actions, and standings, records and rules in the status panel.
- r4 261204 DESIGN-5✎ Walnut, lacquer and engraved cards → Wall Go palette, matte pieces and diagram-led cards. Highlight all valid slots and keep the board stationary during card edits.
- r3 261204 DESIGN-6✎ Auction Bingo tokens and Secret Code stamps → Secret Code stamps and Memory Poker card faces, backs and markers.
- r2 261204 DESIGN-5+ Card Janggi table and movement cards. DESIGN-6+ auction tokens and code card stamps.
- r1 261203 initial
