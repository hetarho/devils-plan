# REVIEW rooms-empty-261222
> st:converted@261222 | scope:apps/web/src/screens apps/web/public/assets apps/web/art | at:ebeb0d3 | base:ARCH@19

## summary
Give the empty room list a small picture, so the screen a first visitor lands on does not look unfinished.

## findings
- F1 [o] P3 apps/web/src/screens/Rooms.tsx:199–207 and apps/web/src/styles/style.css:223: with no open room the list panel holds one muted line, `아직 열린 방이 없어요.`, under four column headings ← the room list is the second screen of every first visit and is usually empty then; a framed panel with a single grey line reads as a failed load, while the games, the covers and the tables are all drawn as pictures →T518

## notes
- Yammy run dsnux5h1 (art lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux, with Codex image generation where needed. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: a picture for the empty room list.
- The coordinator read Rooms.tsx:186–214 and style.css:223, and themes/ThemeImage.tsx for how a picture stays out of the image-free themes. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one new transparent picture, its inventory entry, one `ThemeImage` in the empty state of Rooms.tsx and a small sheet imported by Rooms.tsx. Kept: the three texts and when each shows, `role="status"`, the loading and retrying states without a picture, the list, the headings, every size, padding and font of what exists, no picture in the image-free themes (DESIGN-14), one scrolling page (DESIGN-7). Allow 45 minutes. Checks are in T518. The owner compares the room list with no rooms at selection at 390×700 and 1280×800, in the default and terminal themes.
