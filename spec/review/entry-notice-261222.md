# REVIEW entry-notice-261222
> st:converted@261222 | scope:apps/web/src/screens apps/web/src/App.tsx | at:ebeb0d3 | base:ARCH@19

## summary
Show a notice on the entry screen once, where every other screen shows it.

## findings
- F1 [o] P2 apps/web/src/screens/Entry.tsx:114 and apps/web/src/App.tsx:69–73: bug: the app shell draws the store's notice above every screen, and the entry screen draws the same notice again inside the administrator form ← after a failed administrator sign-in or a lost connection the entry screen shows the same sentence twice, once as a plate and once as bare text, and a screen reader hears two status messages →T514

## notes
- Yammy run dsnui5h3 (second code lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the doubled notice of the entry screen.
- A read-only scout reported F1. The coordinator read Entry.tsx:12–121 and App.tsx:50–80: both read `state.notice` and both render it while the entry screen is shown; the second copy sits inside the form of `details.admin-mode`, which is only in the page when administrator mode is off.
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: remove the second copy and what only it used. Kept: the shell's notice, every notice text, when a notice is set and cleared, the administrator form and its behaviour. Allow 15 minutes. Checks are in T514. The owner checks at selection: enter a wrong administrator password on the entry screen and count the messages.
