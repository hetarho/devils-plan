# REVIEW drag-cues-261222
> st:converted@261222 | scope:apps/web/src/match | at:ebeb0d3 | base:ARCH@19

## summary
Give every match table the two drag cues only Card Janggi has: the piece being dragged dims where it came from, and the place under the finger lights up.

## findings
- F1 [o] P2 apps/web/src/match/match-view.ts:912 and 922 with apps/web/src/match/styles/match.css:36, 42, 272 and 286: the renderer sets `match-drag-source` on the dragged piece and `match-drop-over` on the place under the pointer for every game, but only the Card Janggi layout styles them (lines 272 and 286); the one target cue elsewhere is `.match-drop-ready:hover` inside `@media (hover: hover)` (line 36) ← on a phone the dragged piece stays whole beside its ghost and no place answers the finger, in the fourteen other games that send a drag (secret-code, memory-hands, vault, lone-number and others); every ready place looks alike (line 42) →T520

## notes
- Yammy run dsnui5h3 (second code lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the drag cues of the match tables.
- A read-only scout reported the finding; the coordinator read match-view.ts:900–924 and the five lines of match.css. What a phone shows is inferred: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one new sheet and its import in MatchTable.tsx. Kept: the Card Janggi rules, the ghost (cloned before the class is set), the gestures of DESIGN-18, every existing CSS line, match-view.ts (other open tasks own it), every size and font. Allow 25 minutes. Checks are in T520. The owner compares at selection: drag a card in Secret Code and in Memory Hands on a phone and with a mouse, in the default and terminal themes; Card Janggi must look as before.
