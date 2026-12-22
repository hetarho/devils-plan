# REVIEW control-states-261222
> st:converted@261222 | scope:apps/web/src/styles | at:ebeb0d3 | base:ARCH@19

## summary
Give the small shared controls the same hover, pressed and eased states the main buttons have, in one additive sheet.

## findings
- F1 [o] P3 apps/web/src/styles/sheet.css:50–60, style.css:64 and 249–257, design-system.css:118–125: `.sheet-close`, `.level-more`, the dismiss button of `.game-warning` and `.muted-button` have no pressed state, the first three have no hover state, and `.muted-button` snaps its hover colour ← the close of every sheet, the back link of every pre-game screen and the dismiss of every warning give no answer to a press, while `.primary` and `.secondary` ease their filter (effects.css:94) →T516
- F2 [o] P3 apps/web/src/styles/design-system.css:107–113 and effects.css:96–98: fields and selects snap between their hover and pressed brightness, `.game-choice` eases only its shadow, and in the image-free themes only `.primary` and `.secondary` have a pressed state ← the same press feels different from control to control, and in the terminal and editor themes most controls do not answer at all →T516
- F3 [o] P3 apps/web/src/styles/design-system.css:54 and 114–117, modes.css:39: a disabled `.mode-card` falls to opacity .54 while other disabled controls desaturate at full opacity, and `.mode-card:hover .sprite` changes the duration of a running infinite animation, which by inference jumps its phase on hover in and out ← the three large cards of the room form look and move unlike the controls beside them →T516

## notes
- Yammy run dsnui5h3 (second code lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the states of the small shared controls.
- A read-only scout reported F1–F3. The coordinator read sheet.css:50–60, style.css:62–66 and 249–258, design-system.css:50–56 and 105–125, effects.css:94–102 and modes.css:16–40. The phase jump of F3 is an inference; nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one new sheet of additive rules. Kept: every existing rule and its values, every size, padding, font and press area (T480 and T481 own those, the 32 px height of `.sheet-close` included), the focus ring, no motion beyond a short ease, the quiet themes without animation (DESIGN-13). Two plain `button.frame` of the administrator form (Entry.tsx:78 and 111) are left for the owner: other candidates of this run edit that file. Allow 35 minutes. Checks are in T516. The owner compares at selection, with a mouse and on a phone, in the default and terminal themes: the 닫기 of a sheet, a back link, the dismiss of a warning, a field, a game card and the three cards of the room form.
