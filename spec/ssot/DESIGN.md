# DESIGN Textured game UI
> r3 | Shared tokens, decorative assets, and game presentation

## decisions
- DESIGN-1 [o] Use a locally hosted 650-weight WOFF2 instance of the Hahmlet Korean serif for headings, the wordmark and prominent results. Use a Korean-capable system UI sans for descriptive copy, input controls and metadata.
  - Upstream font is provided by [Hypertype](https://github.com/hyper-type/hahmlet) under [SIL Open Font License 1.1](https://github.com/google/fonts/blob/main/ofl/hahmlet/OFL.txt). Include the license with the font.
- DESIGN-2 [o] Use a dark charcoal textile or paper texture for large surfaces, with legible ivory content and warm light on the borders. Use semantic colors for focus, status, and feedback.
- DESIGN-3 [o] Reuse one lightweight decorative frame texture, drawn with nine-slice CSS border-image. Reuse spacing, typography and surface tokens across the ID screen, room list, settings, lobby, and game.
  - The frame corners retain their geometry across widths. CSS controls spacing and layout. Surface and frame images provide most of the visual texture.
- DESIGN-4 [o] Present the cube assembly as a lit 3D object with softly beveled blocks, readable seams, and a contact shadow. Keep automatic rotation even and preserve the exact puzzle count and visibility. →! PLAY-1
  - The lighter cube faces and readable seams stay distinct against the darker game background. A browser without WebGL can still show the same rotating assembly.

- DESIGN-5 [o] Present Card Janggi as a walnut tabletop with two distinguishable sets of lacquer pieces, marked home squares, and parchment movement cards with original animal engravings. Reuse each card's movement diagram in the hand and during public play. Show legal squares for the selected piece and distinguish captures from empty destinations.
- DESIGN-6 [o] Use color-coded shape stamps on the primary cards in Secret Code and distinct printed suits, patterned backs and placement markers in Memory Poker. Keep shapes distinct when their colors are removed and provide accessible names for interactive components.

## chg
- r3 261204 DESIGN-6✎ Auction Bingo tokens and Secret Code stamps → Secret Code stamps and Memory Poker card faces, backs and markers.
- r2 261204 DESIGN-5+ Card Janggi table and movement cards. DESIGN-6+ auction tokens and code card stamps.
- r1 261203 initial
