# REVIEW ui-motion-261204
> st:open@261204 | scope:public/app.js public/symmetry-view.js public/symmetry.css public/effects.js | at:611c230 | base:ARCH@3

## summary
- Reduce initial page work, keep the Symmetry bench responsive, and let action effects complete reliably.

## findings
- F1 [?] P2 public/app.js:1–42,343–359,474–490: The initial page imports match views and builds the unopened catalogue ← players pay for game screens they have yet to open.
- F2 [?] P2 public/symmetry-view.js:87–123,193–233: Each pointer event repaints the bench and release redraws the old pose ← batched input and request latency make pieces less responsive.
- F3 [?] P2 public/effects.js:174–194: bug: An old fallback can clear a newer animation, and decorative flashes still run with reduced motion ← feedback can be interrupted or uncomfortable.

## notes
- The owner delegated this bounded performance, GUI and effects pass via gusta-self-improve through 21:00 KST, with hourly pushes of the session branch and one final main update.
- Scout base 611c230. Performance scout found 162,318 raw bytes belonging only to ordinary tabletop views and 221 hidden catalogue descendants. Interface scout confirmed the effect replay and reduced-motion issues in Chromium.
- No change to game rules, timing, network protocol, asset ownership or saved state. Tests and browser checks will use the existing ARCH-3 verification contract.
