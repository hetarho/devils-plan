# REVIEW warning-motion-261222
> st:converted@261222 | scope:apps/web/src/play apps/web/src/styles | at:ebeb0d3 | base:ARCH@19

## summary
Let the private game warning arrive with a short motion, and give a sign when the same refusal comes again.

## findings
- F1 [o] P3 apps/web/src/play/GameWarning.tsx:21–26 and apps/web/src/styles/style.css:229–248: the warning switches between `hidden` and shown with no motion, at a corner far from the move ← the only feedback of a refused move pops in where the eye is not →T512
- F2 [o] P2 apps/web/src/play/warnings.ts:34–36: bug: `show(message)` sets the same text again when the same refusal repeats, so nothing on the screen changes ← a player who repeats a refused move sees no response at all and cannot tell that the press was received →T512

## notes
- Yammy run dsnux5h1, owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the motion of the game warning.
- A read-only scout reported F1 and F2. The coordinator read GameWarning.tsx:1–43, warnings.ts:1–65 and style.css:229–255, and found no animation or transition on `.game-warning` in any sheet. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: a new sheet imported by GameWarning.tsx, a count of shows in the warning store, and an attribute or key that restarts the cue. Kept: the warning's text, place, size, `role="alert"`, the dismiss button and the return of focus (PLAY-8), the lost-connection notice and its dismissal, no motion in the quiet themes (DESIGN-13) and for viewers who asked for less. Allow 30 minutes. Checks are in T512. The owner compares screens at selection: make a refused move twice in a row in any turn game, in the default and terminal themes and with reduced motion.
