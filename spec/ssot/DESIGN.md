# DESIGN Textured game UI
> r2 | Shared tokens, decorative assets, and game presentation

## decisions
- DESIGN-1 [o] Use a locally hosted 650-weight WOFF2 instance of the Hahmlet Korean serif for headings, the wordmark and prominent results. Use a Korean-capable system UI sans for descriptive copy, input controls and metadata.
  - Upstream font is provided by [Hypertype](https://github.com/hyper-type/hahmlet) under [SIL Open Font License 1.1](https://github.com/google/fonts/blob/main/ofl/hahmlet/OFL.txt). Include the license with the font.
- DESIGN-2 [o] Use a dark charcoal textile or paper texture for large surfaces, with legible ivory content and warm light on the borders. Use semantic colors for focus, status, and feedback.
- DESIGN-3 [o] Reuse one lightweight decorative frame texture, drawn with nine-slice CSS border-image. Reuse spacing, typography and surface tokens across the ID screen, room list, settings, lobby, and game.
  - The frame corners retain their geometry across widths. CSS controls spacing and layout. Surface and frame images provide most of the visual texture.
- DESIGN-4 [o] Present the cube assembly as a lit 3D object with softly beveled blocks, readable seams, and a contact shadow. Keep automatic rotation even and preserve the exact puzzle count and visibility. →! PLAY-1
  - The lighter cube faces and readable seams stay distinct against the darker game background. A browser without WebGL can still show the same rotating assembly.
  - The cube stage inside Either Or shows this same turning assembly, not a table of layers.
- DESIGN-5 [o] A game screen fills the viewport like a game and never scrolls the page, at desktop and phone sizes alike. Every game uses this one play shell.
  - The title, origin and settings share one compact row above the table.
  - The board panel and the status panel divide the remaining height. They sit side by side on a wide screen and are stacked on a narrow one.
  - A board scales to the space it is given. A panel scrolls inside itself only when its content still cannot fit.
  - Lists that grow without bound, such as catalogues and room lists, keep ordinary page scrolling.

## chg
- r2 261204 DESIGN-4✎ DESIGN-5+ Layer tables for the Either Or cube stage → the turning assembly. Page-length game screens → one play shell that fits the viewport.
- r1 261203 initial
