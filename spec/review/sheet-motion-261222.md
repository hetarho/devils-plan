# REVIEW sheet-motion-261222
> st:converted@261222 | scope:apps/web/src/ui apps/web/src/styles | at:ebeb0d3 | base:ARCH@19

## summary
Let the sheet leave the way it arrives, and fade the dimmed table in and out with it.

## findings
- F1 [o] P3 apps/web/src/ui/Sheet.tsx:27–38 and apps/web/src/styles/sheet.css:3–27: the sheet rises 28 px in 0.2 s when it opens, but nothing animates when it closes, and `.sheet-backdrop` has no transition ← every rules, standings and record sheet of every game snaps shut, and the dim over the whole table appears and disappears in one frame →T505

## notes
- Yammy run dsnux5h1, owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. Candidate 3 of the run: one independent choice, the motion of the sheet.
- A read-only scout reported F1 and read Base UI 1.9.0 in node_modules: `Dialog.Backdrop` and `Dialog.Popup` carry `data-starting-style` and `data-ending-style` and stay mounted until their animations end. The coordinator read Sheet.tsx:1–52 and sheet.css:1–80: the popup is a Motion element that animates `y` and `opacity` on mount and defines no exit; no rule in the app uses either attribute; the wide layout centres the sheet with `inset: 0` and `margin: auto`, not with a transform. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: a new sheet with a fade for the backdrop and a leaving animation for the popup. Kept: `SheetProps`, `SHEET_RISE` and the Motion rise, the focus trap, Escape and the press on the dimmed table, the one scrolling area (DESIGN-7), no motion for viewers who asked for less, every size, padding and font (T480 owns sheet.css). Allow 30 minutes. Checks are in T505. The owner compares screens at selection: open and close the rules sheet of any game by 닫기, by a press on the dimmed table and by Escape, under 761 px and above, in the default and terminal themes and with reduced motion.
