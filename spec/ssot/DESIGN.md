# DESIGN Textured game UI
> r1 | Shared tokens, decorative assets, and game presentation

## decisions
- DESIGN-1 [o] Use a locally hosted 650-weight WOFF2 instance of the Hahmlet Korean serif for headings, the wordmark and prominent results. Use a Korean-capable system UI sans for descriptive copy, input controls and metadata.
  - Upstream font is provided by [Hypertype](https://github.com/hyper-type/hahmlet) under [SIL Open Font License 1.1](https://github.com/google/fonts/blob/main/ofl/hahmlet/OFL.txt). Include the license with the font.
- DESIGN-2 [o] Use a dark charcoal textile or paper texture for large surfaces, with legible ivory content and warm light on the borders. Use semantic colors for focus, status, and feedback.
- DESIGN-3 [o] Reuse one lightweight decorative frame texture, drawn with nine-slice CSS border-image. Reuse spacing, typography and surface tokens across the ID screen, room list, settings, lobby, and game.
  - The frame corners retain their geometry across widths. CSS controls spacing and layout. Surface and frame images provide most of the visual texture.
- DESIGN-4 [o] Present the cube assembly as a lit 3D object with softly beveled blocks, readable seams, and a contact shadow. Keep automatic rotation even and preserve the exact puzzle count and visibility. →! PLAY-1
  - The lighter cube faces and readable seams stay distinct against the darker game background. A browser without WebGL can still show the same rotating assembly.

## chg
- r1 261203 initial
