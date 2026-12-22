# REVIEW symmetric-press-261222
> st:converted@261222 | scope:apps/web/src/games/symmetric | at:ce7aaa2 | base:ARCH@19

## summary
Let the turn buttons, the colour tabs and the buzzer of the Symmetry Puzzle answer a hover and a press.

## findings
- F1 [o] P3 apps/web/src/games/symmetric/symmetric.css:17–34 and 210 with SymmetricGame.tsx:481–523: `.sym-button` has a resting rule, `:disabled` and `:focus-visible` only; the sheet's single `:active` swaps the picture of the buzzer (line 210), and the sheet has no hover rule and no transition ← the turn buttons and colour tabs of the dock do not react to a press, on the screen where a player presses them most, while the controls of the match tables dip when pressed (effects.css, `.match-control`) →T525

## notes
- Yammy run dsnhb5h4 (a fourth lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ce7aaa227b3684470a0f69bd4aa1aaa3a114c08c (main after T477–T500 landed). One independent choice: the pressed and hover looks of the Symmetry Puzzle dock.
- A read-only scout reported the finding at ebeb0d3c; the coordinator listed the `.sym-button` rules and every `:active`, `:hover` and `transition` of the sheet at this base. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one new sheet and its import in SymmetricGame.tsx. Kept: the layout of the dock (DESIGN-8), the look of a chosen colour tab (`aria-pressed`), the buzzer's pressed picture, every size, every existing CSS line, no motion beyond a short ease in the quiet themes (DESIGN-13). Allow 15 minutes. Checks are in T525. The owner compares at selection: the dock of a Symmetry Puzzle at 390 px with a finger and at 1280 px with a mouse, in the default and terminal themes.
