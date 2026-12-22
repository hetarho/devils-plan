# REVIEW hold-bid-seats-261222
> st:converted@261222 | scope:apps/web/src/games/hold-bid | at:ce7aaa2 | base:ARCH@19

## summary
Mark my own seat and the seat that won the last auction on the seat strip of 버티는 손, as the sibling tables do.

## findings
- F1 [o] P2 apps/web/src/games/hold-bid/HoldBidGame.tsx:185–198 with hold-bid.css:145–160: every seat of the strip is `<li className="hold-bid-seat">` with no state, and the sheet has no rule keyed on a seat's state ← DESIGN-16 asks that "my own seat and a round's winning seat are marked by more than a thin line" (spec/ssot/DESIGN.md:79); the sibling tables mark both (games/hi-lo/hi-lo-table.ts:158 `data-me`, games/lone-number/lone-number-table.ts:92 `data-winner`), and here a player finds their own row of win markers only by reading names; the view already carries `table.me.index` and `table.last.winner` (hold-bid-model.ts:12–13) →T521

## notes
- Yammy run dsnhb5h4 (a fourth lane of the run dsnux5h1), owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ce7aaa227b3684470a0f69bd4aa1aaa3a114c08c (main after T477–T500 landed; the other candidates of this run start at ebeb0d3c). One independent choice: the seat marks of 버티는 손.
- A read-only scout reported the finding; the coordinator read the seat list of HoldBidGame.tsx, the `.hold-bid-seat` rule of hold-bid.css, hold-bid-model.ts:8–15 and DESIGN.md:79, and found the two sibling lines again at this base. Nothing was seen on a screen: no browser runs before production (ARCH-3).
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: two attributes on the seat element, one style import and a new sheet. Kept: the size of the strip and of every seat (DESIGN-16: tags keep one size from the first round to the result), every text, the rule that only the winner of an auction is announced and never who bid (GAMES-28), every existing CSS line. Allow 30 minutes. Checks are in T521. The owner compares at selection: a 버티는 손 table with three seats at 390 px and 1280 px after an auction ends, in the default and terminal themes.
