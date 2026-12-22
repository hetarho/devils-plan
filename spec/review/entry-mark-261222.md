# REVIEW entry-mark-261222
> st:converted@261222 | scope:apps/web/src/screens apps/web/public/assets apps/web/art | at:ebeb0d3 | base:ARCH@19

## summary
Give the first screen a face: the site's four-tile mark, drawn as a picture, above the ID form.

## findings
- F1 [o] P3 apps/web/src/screens/Entry.tsx:20–26 and apps/web/src/styles/style.css:10–12: the entry screen is a heading, one field and a button in a panel; the only sign of the site is the 7 px four-square icon of the top bar, while the share card (assets/share/og.jpg) and the app icon show the mark as four brass and dark tiles on the table ← the first screen every visitor sees carries none of the look the rest of the site and its link preview promise →T510

## notes
- Yammy run dsnart5h (art lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux, with Codex image generation where needed. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: a picture of the mark on the entry screen.
- The coordinator read Entry.tsx:1–121, style.css:10–26 and themes/ThemeImage.tsx, and viewed assets/icons/icon-512.png and assets/share/og.jpg: two brass tiles and two dark tiles with brass rims, tilted about ten degrees, on dark cloth. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one new transparent picture, its inventory entry, one `ThemeImage` in Entry.tsx and a small sheet imported by Entry.tsx. Kept: the heading, the texts, the form, its order and its focus on entry, the panel and its kit, every size, padding and font (T480 and T481 own those), no picture in the image-free themes (DESIGN-14), the top bar. The picture takes its room above the heading and steps aside on a short window so the button stays in view. Allow 45 minutes. Checks are in T510. The owner compares the entry screen at selection at 390×700, 360×560 and 1280×800, in the default and terminal themes.
