# REVIEW stage-fit-261204
> st:converted@261204 | scope:public/app.js | at:03d95d5 | base:ARCH@3

## summary
- Coalesce overlapping fit and clipping observations so active tables do less layout work during size and content changes.

## findings
- F1 [o] P2 public/app.js:979–996: Status and board observers call their measurement functions independently ← resize and text updates can repeat the same layout work before the next paint. →T041

## notes
- The owner delegated bounded performance and GUI improvements through 21:00 KST. Scope is the existing measurement scheduling only.
- On Chromium in Auction Practice at 1240×640, 36 frames alternating stage height and text updates caused 75 fit callbacks and 204 layouts. A read-only prototype reduced those to 38 and 109 with settled zoom .82, heights 510/510 and clipping unchanged. Frame-time change was inconclusive.
- Keep DESIGN-7 layout, board readability, focus, clipping, sheet opening, and overflow fallback. Keep the current zoom algorithm and eligibility. Limit 40 minutes.
