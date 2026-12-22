# IDEATION word-association
> st:ready@261216 | stage:1 | A Korean word-association library with three interchangeable ways to score, used by Hidden Word

## vision
- Rebuild the scoring from zero instead of patching it, and leave something that lasts: a library and data that others can use.
- One question, "how strongly does this hint bring that word to mind?", with three ways to answer it: statistics, a live AI judge through an API key, and a small trained model.
- Scores should feel right to Korean speakers and still make a good game.

## explored
- [o] Improve the offline scores first. Prefer direct associations and give a strong score to an indirect one only with specific corroboration. Apply a new table to the game only if it passes the comparison ← owner 261216, “직접 연상을 우선하고, 간접 연상도 뚜렷할 때만 높이기”
- [o] One library, one interface, three engines that can be swapped ← the owner wants to choose how a game is scored
- [o] Engine 1, statistics: the current signals and coefficient profile, already separated as word-similarity ← explainable, needs no key, and catches compounds such as 대기 ← 열 that a language model misses
- [o] Engine 2, live AI: one call per hint to a small model ← 0.34 s at the median with Gemma 4 31B and 0.62 s with Claude Haiku 5.5; $0.023 and $0.034 per 1,000 hints
- [o] Engine 3, trained: a Korean encoder fine-tuned on scores given by open-weight models ← it beats the current table on unseen answers and needs no key at play time
- [o] Teachers with open licences only: Gemma 4 31B (Apache 2.0) and DeepSeek V4.1 Flash (MIT) ← the owner wants the result to be publishable
- [o] Players rate scores, and the trained engine is retrained from the ratings from time to time ← the owner prefers this to a one-off rating session
- [o] Display scale and the spread of 95% words per answer are tuned apart from the engines ← the game can be balanced without retraining
- [x] Raise or blend the current table by the hint's position inside its answer ← a small gain on a table that is being replaced; the uneven answers it exposed (315 without a 95% word, 126 for 나무) become a requirement for the new scale
- [x] Two short vectors per word trained on public word vectors ← no better than plain cosine on unseen answers (0.68 against 0.69 with fastText vectors, 0.44 against 0.47 with a text-embedding model), worse than the current table on WS-353, and 17 or more of 80 orderings flipped
- [x] Port the statistics engine to Go or Rust now ← a live lookup already takes about 1 µs, and a better method gained more than another language

## shape
- First delivery: compare the existing table, improved offline statistics and a locally trained candidate on the same examples. Use one common scale. Leave room settings, live calls and collecting ratings for the wider library plan below.
- Reference cases measured 261216 on `expanded-2012-v2` (hint → answer). For 양궁, 활 93.5, 화살 87, 석궁 85 and 주몽 52.5 trail 농구 and 탁구 at 95. For 고무, 천연고무 92.5 trails 플라스틱 95.5. Both answers have exactly five non-exact clues reaching 95. Both targets occur in the pilot training split. Track them openly and measure generalisation on different answers.
- flow: hint + target → engine(statistics | live AI | trained) → raw association → display scale → game percentage
- library: the same call for every engine; each result names its engine and version; a batch call fills a table for a fixed answer list
- live AI: the first answer for a pair is kept for the whole match, so the same hint never scores twice; on a timeout or error another engine answers ← the same question to Haiku gave the same score only 36% of the time, 4 points apart on average and 80 at most
- feedback: after a match a player marks a score as too low, right or too high → ratings collect → retrain → the new model replaces the old one only if it does better on a fixed test set. Scores never change during a match, and one player's repeated votes count once per pair
- gate: the trained engine does not become the default until it beats the current table on a fresh human test set and flips no everyday ordering
- test set: human ratings that no engine was tuned on; the 75 broadcast clues are used up
- v1: the library with three engines, one evaluation, and a choice of engine for a Hidden Word room / not: public release, a rating page, other languages

Measured 261213. Pairs whose answers are in human tests were kept out of training.

| engine | WS-353, 134 pairs | broadcast rank, 38 pairs | unseen answers against the teachers, 3,901 pairs |
|---|---|---|---|
| current table | 0.734 | 0.705 | 0.796 |
| live Gemma 4 31B | 0.841 | 0.763 | - |
| live Claude Haiku 5.5 | 0.813 | 0.729 | - |
| trained, KLUE RoBERTa base | 0.832 | 0.797 | 0.856 |
| trained + current table | 0.826 | 0.838 | - |

- Trained against the current table: WS-353 +0.098 [0.019, 0.179]; broadcast +0.093 [−0.133, 0.305]. The current table was itself fitted on 28 of those 38 clues; on the 10 others it gets 0.877 and the trained engine 0.607, so nothing here shows the trained engine to be better on the broadcast. Language models may have seen WS-353.
- Training: 43,647 pairs labelled for $0.38 in under five minutes, then 380 s on an M1 Max. With a quarter, half and all of the pairs the unseen-answer figure is 0.804, 0.838 and 0.856. Training again gave 0.859. A larger encoder copies its teachers better (0.878) but agrees with people no better (WS-353 0.802).
- Trained engine on a CPU: 61 ms per pair, measured while the machine was busy; 110.6 million parameters, 442 MB before compression. It flips 4 of 80 orderings, where the current table flips none of the 67 it can read.

## views
- -

## prototype
- -

## domains
- [o] GAMES: priorities for direct and indirect associations, fixed offline scoring and the comparison required to change editions →GAMES
- [o] ARCH: the library's engines, its model file, and the rule that a paid call runs only on the server
- [o] GAMES: how Hidden Word scores a hint, the display scale, the dealable answers, and what computer seats use when a room is scored by AI
- [o] PLAY: choosing the engine for a room, and rating a score after a match
- [?] ADMIN: who may turn on live AI scoring, and a spending limit

## open
- Who pays for live AI scoring: the server's key, as the AI seats of Wall Go do, or a key that a player enters? A player's key is a secret the site would have to protect.
- Does a room choose its engine, or does the owner choose it for the whole site?
- Are ratings stored without any link to a person, and for how long?
- Do the KLUE model weights allow publishing a fine-tuned copy? The benchmark is CC BY-SA 4.0, but the model page names no licence.
