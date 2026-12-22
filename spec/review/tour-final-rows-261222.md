# REVIEW tour-final-rows-261222
> st:converted@261222 | scope:apps/web/src/results | at:ce7aaa2 | base:ARCH@19

## summary
Give the final standings of a tournament the own-row mark and the one-by-one arrival its round ranking already has.

## findings
- F1 [o] P3 apps/web/src/results/Tournament.tsx:148–155 against 303–312, with styles/modes.css:118–119: a round ranking row gets `data-self` and a delay of `min(index, 10) × 70 ms`, and `.tour-ranking li[data-self]` is ringed; a row of the final standings on the champion screen gets neither, and the ring there is `li:first-child`, the champion ← on the last screen of a tournament every row rises at once and a player who did not win has to read the names to find their own place, although every round before marked it →T527

## notes
- Yammy run dsnhb5h4 (a fourth lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ce7aaa227b3684470a0f69bd4aa1aaa3a114c08c. One independent choice: the final standings of a tournament.
- A read-only scout reported the missing delay; the coordinator read both lists and the two CSS lines at this base and found the missing own-row mark. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: the two attributes on the rows in Tournament.tsx, one new sheet and its import. Kept: the champion's ring on the first row, the order and words of the list, the row height, every existing CSS line, no motion in the quiet themes or with reduced motion (DESIGN-13; workspace.css:195–206 already silences these rows). Allow 20 minutes. Checks are in T527. The owner compares at selection: the last screen of a tournament as the champion and as another place, at 390 px, in the default and terminal themes.
