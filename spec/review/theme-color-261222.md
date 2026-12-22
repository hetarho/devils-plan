# REVIEW theme-color-261222
> st:converted@261222 | scope:apps/web/index.html apps/web/src/themes | at:ebeb0d3 | base:ARCH@19

## summary
Make the phone browser's own bar follow the theme the player chose, and tell the browser the page is dark before the style sheet arrives.

## findings
- F1 [o] P3 apps/web/index.html:16 and apps/web/src/themes/preference.ts:38–56: `theme-color` is fixed at `#12100e` and `applyTheme` never touches it ← in the terminal theme (canvas `#000000`) and the editor theme (canvas `#181b22`) a phone draws its address and status bar in the default theme's warm charcoal, a band of another colour above the page (DESIGN-12 applies the selection across every screen) →T509
- F2 [o] P3 apps/web/index.html: there is no `color-scheme` meta; `color-scheme: dark` arrives only with design-system.css:2 ← by inference the first paint before the style sheet loads, and the browser's own surfaces, start light on a dark site →T509

## notes
- Yammy run dsnux5h1, owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the browser's own bar.
- A read-only scout reported F1 and F2. The coordinator read index.html:1–40, preference.ts:1–57 and catalog.ts (the canvas tokens of the two workspace themes) and grepped for `theme-color` and `color-scheme`: one hit each, as named. Nothing was seen on a device: no browser runs before production (ARCH-3), so F2 stays an inference.
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one meta line in index.html, a pure function that names a theme's bar colour, and its use in `applyTheme`. Kept: the default colour `#12100e`, the themes and their tokens, the saved preference, the web manifest (it describes the installed app, which opens in the default theme). Allow 20 minutes. Checks are in T509. The owner checks on a phone at selection: switch between the three themes and look at the browser's bar.
