# REVIEW notices-261222
> st:converted@261222 | scope:apps/web/src/styles apps/web/src/screens apps/web/src/themes | at:ebeb0d3 | base:ARCH@19

## summary
Draw the page notice as the plate the in-game warning already is, show the reconnect wait as a wait and not as an error, and keep a notice distinct in the terminal and editor themes.

## findings
- F1 [o] P3 apps/web/src/styles/style.css:228: the page notice is error-coloured text on the quiet surface with no rim, while the in-game warning at style.css:229–247 is a plate with a border ← a refused action on the entry, the room list or the lobby reads as a stray line of text →T508
- F2 [o] P2 apps/web/src/screens/RoomScreen.tsx:24–30 and apps/web/src/styles/effects.css:130: bug: the wait `방에 다시 연결하는 중…` is drawn with `.notice`, so it takes the error colour and the refusal shake ← every reload inside a room looks like a failure →T508
- F3 [o] P2 apps/web/src/themes/catalog.ts:36–50: bug: the terminal theme sets `--workspace-error` to the ink colour and no theme sheet styles `.notice` ← a notice there is white text on black like any paragraph, against DESIGN-13 (alerts stay distinguishable) →T508

## notes
- Yammy run dsnui5h3 (second code lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the page notices.
- Two read-only scouts reported F1–F3 independently. The coordinator read style.css:225–248, effects.css:130, RoomScreen.tsx:15–34, App.tsx:62–76 and catalog.ts:36–50, and found no `.notice` rule in themes/*.css. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: a new sheet that gives `.notice` a rim and a start bar drawn with box-shadow, a wait tone for the reconnect line set by one attribute, and a visible rim in the workspace themes. Kept: every notice text, `role="status"`, the store's notice, the return to the room list (ARCH-8), the in-game warning, the notice's size, padding and font (T480 and T481 own style.css:228). Allow 30 minutes. Checks are in T508. The owner compares screens at selection in all three themes: a refused ID on the entry screen, a reload inside a room, and a room closed while in its lobby.
