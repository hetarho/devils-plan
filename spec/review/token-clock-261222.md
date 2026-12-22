# REVIEW token-clock-261222
> st:converted@261222 | scope:apps/web/src/results | at:ce7aaa2 | base:ARCH@19

## summary
Let the 60-second countdown for alliance tokens warn in its last five seconds, as the clock of a game does.

## findings
- F1 [o] P3 apps/web/src/results/Tournament.tsx:183 with apps/web/src/play/AnswerClock.tsx:34 and 41 and apps/web/src/styles/effects.css:133: the token countdown is `<p className="observation-clock tour-clock" data-clock="">` and never sets `data-urgent`; the clock of a game sets it for its last five seconds, and `.observation-clock[data-urgent]` already has its warning look ← the one timed choice of the tournament screen (60 s, apps/server/src/modes/tournament.ts:29) runs out with no warning, while every game warns →T522

## notes
- Yammy run dsnhb5h4 (a fourth lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ce7aaa227b3684470a0f69bd4aa1aaa3a114c08c (main after T477–T500 landed). One independent choice: the warning of the token countdown.
- A read-only scout reported the finding at ebeb0d3c; the coordinator found the same lines again at this base. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: one attribute on the countdown and one pure function for when it is urgent. Kept: the flow of the token choice (PLAY-7), the words of the countdown, its size and place, the quiet themes without animation (themes/workspace.css:196 already stops it there), every CSS line. Allow 15 minutes. Checks are in T522. The owner compares at selection: the last ten seconds of a token choice in a tournament room, in the default and terminal themes.
