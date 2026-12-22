# REVIEW sound-sign-261222
> st:converted@261222 | scope:apps/web/src/screens | at:ebeb0d3 | base:ARCH@19

## summary
Draw the off state of the compact sound button with a line of the site's own, so it does not depend on how a device stacks a combining character.

## findings
- F1 [o] P3 apps/web/src/screens/TopBar.tsx:71 with apps/web/src/themes/workspace.css:241–279: in the narrow top bar of a game the sound button shows only its icon, the label being clipped, and off is the note `♪` followed by U+0338, a combining overlay; no rule styles `.sound-toggle[aria-pressed]` ← when the note and the overlay come from different fallback fonts the slash lands beside the note or is missing (inference; glyph coverage per device is unknown), so off can look like on or like a broken glyph, on the one screen where the words are hidden →T517

## notes
- Yammy run dsnux5h1, owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the sign of the sound button.
- A read-only scout reported the finding; the coordinator read the lines it names. What a device or a screen shows is inferred: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: the one glyph expression of TopBar.tsx:71, one style import there, and a new sheet. Kept: the labels 소리 켜짐 and 소리 꺼짐, `aria-pressed`, the disabled state in quiet themes, the `.sound-toggle` selector that an E2E spec uses, the size and place of the button, and where the icon is shown or hidden (themes/workspace.css:41–44 and 270–272). Allow 15 minutes. Checks are in T517. The owner compares at selection: a game at 390 px wide with the sound on and off in the default theme, and off in the terminal theme.
