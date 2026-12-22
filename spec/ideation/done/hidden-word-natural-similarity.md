# IDEATION hidden-word-natural-similarity
> st:converted@261208 | stage:1 | Hidden Word scores that feel right and reach 95% naturally

## vision
- With the insect 파리 as the answer, 프랑스 scored 71.5% and 영국 75.5%. A rebuild of that column showed why. 프랑스 starts at 97.5%. It loses 14.0 to the fitted correction, whose fastText slope is −47, and 12.0 to the penalty for hints without dictionary support. Hints closer to Paris score lower: 런던 67.5 < 프랑스 71.5 < 영국 75.5 < 독일 79 < 이탈리아 80.
- Owner, 261208: "95%를 억지로 맞추려고 하면 안되고 자연스럽게 95%가 되도록 해야해. 벡터값들과 유사도를 정말 공감되도록 하는게 중요해. 알고리즘을 일정하게 하드코딩하면 안되고."
- Core value: a closer hint never scores lower, and 95% happens only because a hint really is that close.

## explored
- [o] One similarity value per pair, turned into a percentage by one monotone curve. No transition gate, no 94.5 cap for ordinary clues, no uncorroborated penalty, no per-clue correction ← owner, 261208
- [o] Signals (fastText, dictionary senses and relations, compound heads, Wikipedia co-occurrence and articles, the indirect concept path) may be combined. Every weight is non-negative, so more evidence on any signal never lowers a score ← owner, 261208
- [o] The 55 broadcast clues fit only the curve and the signal weights, never single clues ← owner, 261208
- [x] Keep fitting each broadcast clue as closely as possible ← its gates and penalties caused the 파리 inversion
- [x] Broadcast as a loose reference only ← the owner kept the broadcast fit for the curve and the weights
- [o] A homonym answer scores each hint by its closest sense: 프랑스 → 파리 and 곤충 → 파리 can both be high, and 프랑스 alone may reach 95% ← owner, 261208
- [x] Score by the envelope's sense first, or by the envelope's sense only ← owner chose the closest sense
- [o] How many hints reach 95% follows the similarity and differs per answer. No fixed top-N, and no minimum count is guaranteed ← owner, 261208
- [x] The same top N (about 50) for every answer ← it forces the count
- [o] Checks: an intuitive ordering set (pairs people take for granted, such as 파리: 프랑스 > 영국 and 두부: 순두부 > 소면) where no pair may flip; a human similarity benchmark (Korean WS-353, Spearman); the broadcast error with missed and premature transitions ← owner, 261208
- [x] Compare per-answer ranking tables of two or three variants on a screen ← owner skipped the prototype stage
- [o] Computer presenters still pick hints from the envelope's intended sense (unchanged GAMES-16 rule)
- [o] Bot level calibration (GAMES-20) is measured again on the new scores
- [o] The dictionary link reader strips the copula 이다, so the line "수도는 파리이다" in 프랑스's gloss links 프랑스 to 파리

## shape
- flow: signals per (answer, hint) → one non-negative combination per sense → closest sense → one monotone curve → percentage (exact answer 100%)
- v1: rebuilt scores.bin and association data, builder without gates, caps or penalties, the three checks in the build report, bot calibration measured again / not: new runtime file formats, a scoring screen, LLM-judged similarity

## views
- -

## prototype
- -

## domains
- [o] GAMES: GAMES-16's Hidden Word scoring bullet (one similarity, closest sense, natural 95%, the three checks) and the GAMES-20 calibration measured again →GAMES

## open
- -
