# REVIEW play-sheet-261204
> st:converted@261204 | scope:public/play.css | at:611c230 | base:ARCH@3

## summary
- Preserve the game information button and the stage position when the rules and records move into a modal.

## findings
- F1 [o] P2 public/play.css:77,90: bug: Modal opening hides the focused information button and can move the game stage ← native modal closing is unable to restore focus to a hidden button. →T039

## notes
- The owner delegated bounded desktop and mobile GUI polish through 21:00 KST.
- Chromium scout observed focus on BODY after Escape, close button or backdrop across two widths. On mobile the status area dropped from 79 to 49 CSS pixels and the stage moved 30 pixels while open. A CSS prototype retained focus and geometry in all six cases.
- Adopted scope preserves DESIGN-7 modal behaviour and closed-state status rules. No JavaScript, scoring or network changes. Limit 15 minutes.
