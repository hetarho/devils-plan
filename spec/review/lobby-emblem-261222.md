# REVIEW lobby-emblem-261222
> st:converted@261222 | scope:apps/web/src/screens apps/web/art | at:ebeb0d3 | base:ARCH@19

## summary
Keep the emblem a player chose with the mode in view where they wait: the heading of the lobby.

## findings
- F1 [o] P3 apps/web/src/screens/Lobby.tsx:59–66 with screens/screen-logic.ts:36–60 and styles/modes.css:46–47: the trophy or the lodge a player saw on the mode card and again on the room form (`.mode-note .sprite`, 56 px) is gone once the room exists; the lobby heading is a title and one line ← the screen where players wait the longest has no picture in the illustrated theme, and only words say which kind of room this is →T526

## notes
- Yammy run dsnart5h (the art lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the emblem of the mode in the lobby.
- A read-only scout reported the finding; the coordinator read the lines it names. What a device or a screen shows is inferred: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one Sprite in the lobby heading, one new sheet imported by Lobby.tsx, and the new uses in the art inventory. No new picture is generated: the three frames are in the FX atlas. Kept: the title, the intro, the seats, the invite, the start button, where focus lands, the image-free themes without a picture, and every existing CSS line. Allow 20 minutes. Checks are in T526. The owner compares at selection: a casual and a tournament lobby (a practice room has no lobby) at 390 px, 768 px and 1280 px in the default theme, and one in the terminal theme (no emblem there).
