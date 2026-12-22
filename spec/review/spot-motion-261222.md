# REVIEW spot-motion-261222
> st:converted@261222 | scope:apps/web/src/games/spot-diff | at:ce7aaa2 | base:ARCH@19

## summary
Give the marks of Spot the Difference the motion every other table has: a placed X stamps in, a hit or a miss answers, and the review shows its rings one after another.

## findings
- F1 [o] P3 apps/web/src/games/spot-diff/spot.css (whole sheet; `.spot-x` at 109, its hit and miss states at 125 and 132, `.spot-place` at 139, `.spot-button` at 190 and 201): the sheet has no animation, no transition, no hover and no pressed rule at all ← a placed X, the hit and miss verdicts and the rings of the review all appear at once, and the submit button answers only to keyboard focus, while the other tables of the site stamp, pop and shake (effects.css) →T523

## notes
- Yammy run dsnhb5h4 (a fourth lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ce7aaa227b3684470a0f69bd4aa1aaa3a114c08c (main after T477–T500 landed). One independent choice: the motion of the marks of Spot the Difference.
- A read-only scout reported the finding at ebeb0d3c; the coordinator counted zero lines with animation, transition, :hover or :active in spot.css at this base. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one new sheet and its import in SpotGame.tsx. Kept: where a mark sits (both marks are placed with `transform: translate(-50%, -50%)`), the size of the board and of the marks, the blank curtain and the timing of the game (GAMES.md:68), every existing CSS line, no motion in the quiet themes (DESIGN-13) and for viewers who asked for less. Allow 30 minutes. Checks are in T523. The owner compares at selection: place and remove marks, then watch a review with hits and misses, at 390 px and 1280 px in the default theme, and once in the terminal theme (no motion there).
