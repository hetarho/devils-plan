# REVIEW table-wait-261222
> st:converted@261222 | scope:apps/web/src/play | at:ebeb0d3 | base:ARCH@19

## summary
Replace the developer's sentence a player can meet in place of a game table with a line meant for players.

## findings
- F1 [o] P3 apps/web/src/play/PlayRoom.tsx:117–121 with 131–133 and 164–171: when a game runs and neither a screen of its own nor the match table has anything to draw (no match payload yet, or a game without a screen), the shell shows `<p className="empty-list" role="status">이 게임 화면은 이어지는 작업에서 옮겨 와요.</p>` ← the sentence is a note from the port of the game screens ("this game screen is moved over in a following task"); a player who meets it, even for a moment, reads a message about the site's construction; every game has a screen now, so the remaining case is the wait for the first table (inference: how long that state lasts was not measured) →T524

## notes
- Yammy run dsnart5h (the art lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. One independent choice: the words of the table that is not ready.
- Two read-only scouts named the sentence and made no proposal because it is copy; the coordinator read PlayRoom.tsx:84–175. Level ux allows a change of words on a waiting state; no SSOT decision names this sentence (searched spec/ssot for it). Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: the words of that one paragraph. Kept: its element, class and `role="status"`, when it is shown, everything else of PlayRoom.tsx. Allow 10 minutes. Checks are in T524. The owner decides the words at selection; the proposal is "게임 판을 준비하고 있어요."
