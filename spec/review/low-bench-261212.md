# REVIEW low-bench-261212
> st:converted@261212 | scope:apps/web/src/games/symmetric | at:94dd53a | base:ARCH@14

## summary
Give the illustrated Symmetry Puzzle bench a playable area where three rows of buttons do not fit beside it.

## findings
- F1 [o] P2 apps/web/src/games/symmetric/symmetric.css:1–9,158–170,232–270: bug: a 466×147px stage cannot fit the three control rows next to the table or leave room above the bottom dock ← the entire puzzle disappears in the illustrated theme at 498×292 →T403

## notes
- The 23:00 KST delegation covers this narrow follow-up. The T402 submission 94dd53a3c6098969e1a75e30e45c6387865f31e5 retains the existing bottom dock on very low screens. Both the old and the proposed table have a 0×0 SVG on the measured 498×292 illustrated screen. The coordinator compared the before and after images to the isolated arrangement proposed by /root/bench. At that size, the two-row mockup with a 288px dock fits a 160×130px bench and 44px buttons. The browser measurements report all three pieces and six controls reachable.
- Approved after T402. Fit the same feedback, colour buttons, turn controls and buzzer alongside the table in two rows on very low screens when space allows. Keep T402 where the three rows fit. No new scrolling or smaller buttons. Retain the board orientation, geometry, controls, keyboard and touch mapping, and the existing hiding and theme policies. Limit to symmetric.css. Run the focused checks in T403 and typecheck. Allow 20 minutes. The shared gate runs the full suite and CI runs app E2E.
