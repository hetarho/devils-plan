# REVIEW touch-defaults-261222
> st:converted@261222 | scope:apps/web/src/styles apps/web/src/play/styles | at:ebeb0d3 | base:ARCH@19

## summary
Replace the browser's own tap box, selection colour, scrollbar colour and pull-to-refresh in play with looks that belong to the site.

## findings
- F1 [o] P3 apps/web/src/styles: no rule sets `-webkit-tap-highlight-color` ← on a phone every tap paints the browser's translucent rectangle over shaped kit buttons, picture cards and board cells →T513
- F2 [o] P3 apps/web/src/styles: there is no `::selection` rule, and `scrollbar-color` is set in three places only, each with its own literal (play/styles/tabletop.css:23, games/garden/garden.css:59, match/styles/match.css:1184) ← selected text is the system blue on charcoal, and the sheet and the status panel scroll with the browser's grey bar →T513
- F3 [o] P3 apps/web/src/play/styles/play.css:3: the play page is `height: 100dvh; overflow: hidden` with no `overscroll-behavior` on the page ← by inference a downward swipe on a table can start the browser's pull-to-refresh and reload the page in the middle of a game →T513

## notes
- Yammy run dsnui5h3 (second code lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the browser defaults that show through on touch.
- A read-only scout reported F1–F3. The coordinator ran the greps again: no `tap-highlight` and no `::selection` in apps/web/src, `scrollbar-color` in exactly the three files named, `overscroll-behavior` only on inner scrollers, and read design-system.css:105–118 and effects.css:94–96 for the pressed looks that exist. None of it was seen on a device: no browser runs before production (ARCH-3), so F3 stays an inference.
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one new sheet with about five rules built from the tokens. Kept: every existing hover, pressed and focus rule, the focus ring, pull-to-refresh on the list screens, all sizes, paddings and fonts. Turning off pull-to-refresh during a game is part of this choice and is the owner's to accept at selection. Allow 25 minutes. Checks are in T513. The owner checks on a phone at selection: tap a kit button and a game card, long-press a line of text, swipe down on a game table, and open the rules sheet to look at its scrollbar, in the default and terminal themes.
