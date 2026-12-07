# IDEATION match-records
> st:open@261207 | stage:1 | Let players keep, replay and share their recent matches

## vision
- Players want to look back at their recent matches and show a match to someone else. With the rebuild's deterministic engines (ideation/done/arch-rebuild), a replay is the seed and the actions run again.
- Bot calibration (GAMES-20) needs real human play. On 261206 service records were rejected for the human comparison because no privacy policy existed; this document is that policy.
- Owner, 261207: keep this as ideation only for now and do not task it with the rebuild.

## explored
- [o] Identity: the anonymous device ID from the rebuild; no sign-up
- [o] Each person keeps their latest 50 matches. A replay links to a list of owners; deleting a match removes it from my list only; a replay with no owners left is deleted ← owner, 261207: saves database space
- [x] Deleting a match deletes it for every participant ← one person would erase other people's records
- [o] Screens: 내 기록 list (date, game, rank), delete, replay viewer and sharing
- [o] Replay viewpoint: the spectator view. No private information (hands, hidden choices) is shown, and every viewer sees the same replay ← owner, 261207
- [x] The replay from my own seat, or with every hand revealed ← the owner wants one identical replay without private information
- [o] Sharing: a link anyone can open; nicknames show in it; any owner can block sharing of that replay ← owner, 261207
- [x] Sharing limited to participants, or links only the host can manage ← owner chose open links that any owner can block
- [o] After a rule or bug change, a replay recorded with an older engine version shows "이전 규칙이라 재생할 수 없어요"; its list entry and rank remain ← no extra storage
- [x] Store the view changes so older replays still play after a rule change ← more storage
- [o] Anonymous aggregates (no nickname, no device ID) feed the GAMES-20 human comparison for bot calibration
- [x] Social login, ratings and rankings ← a later plan

## shape
- flow: match ends → record (seed, actions, engine version, seats) → owners linked → 내 기록 → replay (spectator view) → share link (any owner can block)
- v1: list, delete, replay, share, calibration aggregates / not: ratings, rankings, social login, own-seat or full-reveal replays

## views
- -

## prototype
- -

## domains
- [o] RECORD: new domain for retention and the 50-match cap, ownership and orphan deletion, sharing and blocking, replay viewpoint and engine versions, calibration use
- [o] GAMES: GAMES-20's human comparison may use the anonymous aggregates (revises the 261206 rejection)
- [o] DESIGN: the 내 기록, replay and sharing screens
- [o] PLAY: where 내 기록, replays and sharing sit in the flow

## open
- Does the 1-year automatic deletion chosen earlier still apply on top of the 50-match cap?
- After an owner deletes a match, does their nickname still show in the other owners' replays and shared links?
- Calibration aggregates must be taken before an orphan replay is deleted: when and how
- Wireframes (stage 2) for 내 기록, the replay viewer and sharing before the SSOT
