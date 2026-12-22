# REVIEW picker-steps-261222
> st:converted@261222 | scope:apps/web/src/screens apps/web/src/styles | at:ebeb0d3 | base:ARCH@19

## summary
Let each step of the game picker arrive like every other screen, and let its cards rise in as room rows and lobby seats do.

## findings
- F1 [o] P3 apps/web/src/screens/Picker.tsx:104, 153 and 202 with apps/web/src/styles/effects.css:91: the picker's three steps return the same root `section.screen.catalogue-screen` from one component without a key, so by React's reconciliation the node stays and `fx-screen` plays only when the picker first opens ← bundle, game list and setup swap in place with no motion, while entry, rooms, the room form and the lobby each settle in →T515
- F2 [o] P3 apps/web/src/styles/effects.css:104–105: lobby seats and room rows rise in with `fx-rise`, and the standings rise in a cascade, but the bundle cards and game cards of the picker appear all at once ← the richest list of the site, the one made of pictures, is the only list that pops →T515

## notes
- Yammy run dsnux5h1, owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the motion of the game picker.
- A read-only scout reported F1 and F2. The coordinator read Picker.tsx:100–106, 150–155 and 199–204 and effects.css:88–112 and 172–180. F1 is an inference from how React keeps a node of the same type and place; nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: a key on each of the three root sections and a new sheet imported by Picker.tsx that gives the cards a short capped cascade. Kept: the steps, their headings and texts, what each card does, where focus lands after a step change, the one scrolling page with the moving-on button in view (DESIGN-7), no motion in the quiet themes (DESIGN-13) and for viewers who asked for less, every size, padding and font. Allow 30 minutes. Checks are in T515. The owner compares at selection: as host go 게임 고르기, a bundle, a game and back, at 390 px and 1280 px, in the default and terminal themes and with reduced motion.
