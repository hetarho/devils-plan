# Verdict on the candidate edition `expanded-2012-v3` (T429)

Measured 2026-12-16. **Verdict: fail. The game keeps `expanded-2012-v2`.** No game file, profile or released table changed.

| condition (GAMES-31, GAMES-20, GAMES-22) | result |
| --- | --- |
| complete, verified data | pass |
| public examples | **fail** |
| everyday orderings | **fail** |
| independent human test | **unmeasured** |
| eligibility of the reference answers | **fail** |
| six consecutive deals | pass |
| bot rules | pass |

- **Public examples.** 활 and 화살 do not beat 농구 or 탁구 for 양궁, and 화살 falls. 천연고무 does not rise for 고무 and stays below 플라스틱. 고무 has 2 other words at 95%, not the 5 a deal needs.
- **Orderings.** The candidate reverses 도마: 칼 (the closer word) scores below 접시. v2 reverses none of the 67 readable pairs.
- **Eligibility.** 고무 cannot be dealt. 양궁 can.
- **Independent test.** None of the 48 frozen comparisons (24 direct, 24 indirect) has a human judgement, so agreement, its intervals and the weak-control rate have n = 0. No frozen target overlaps an inspected set or the fitting pairs of T427. This alone would prevent a pass.

Nothing was changed after these figures were read. The figures in full are in [`association-results.json`](association-results.json).

## The whole table, 165,038 × 2,012

Both editions' shards verify. Each column has one exact 100% on the answer's own row, and each nearest list agrees with a full scan of its column.

| | v2 | candidate |
| --- | ---: | ---: |
| non-exact cells at 95% or more | 16,318 | 10,667 |
| per answer at 95%: min, 25%, median, 75%, 90%, max | 0, 1, 4, 10, 20, 126 | 0, 1, 2, 6, 13, 114 |
| answers with no other word at 95% | 315 | 484 |
| dealable answers (5 or more) | 972 | 685 |

330,356,439 of 332,056,456 cells differ by at least half a point. At 95%, 1,462 cells are gained and 7,113 lost. 18 answers become dealable and 305 stop being so. 31 answers gain their first word at 95% and 200 lose their last. The answers are named in the JSON.

Words at 95% or more for the reference answers:

| answer | v2 | candidate |
| --- | --- | --- |
| 양궁 | 5: 국궁 95.5, 경기 95, 농구 95, 탁구 95, 펜싱 95 | 6: 국궁 96.5, 경기 95, 농구 95, 배구 95, 탁구 95, 펜싱 95 |
| 고무 | 5: 고무나무 97.5, 생고무 96.5, 플라스틱 95.5, 라텍스 95, 탄력 95 | 2: 고무나무 97, 생고무 95 |

## Reference pairs and their evidence

Each score was recomputed from the build's sources and equals the table cell. A change is the candidate's weight × scaled signal minus the shipped profile's; the three largest are shown, all of them are in the JSON. The last column reads the pair the other way round, where the hint is itself an answer.

| hint → answer | v2 | candidate | similarity | largest changes | reversed, v2 → candidate |
| --- | ---: | ---: | --- | --- | --- |
| 천연고무 → 고무 | 92.5 | 92.5 | 0.427 → 0.430 | in-cond0.5k5 -0.090, co-occurrence -0.049, in-direct +0.048 | - |
| 플라스틱 → 고무 | 95.5 | 93.0 | 0.523 → 0.438 | in-cond0.5k5 -0.094, co-occurrence -0.070, fastText +0.065 | 95.5 → 94.5 |
| 라텍스 → 고무 | 95.0 | 91.0 | 0.473 → 0.403 | in-cond0.5k5 -0.117, co-occurrence -0.072, in-direct +0.038 | - |
| 탄력 → 고무 | 95.0 | 90.5 | 0.488 → 0.385 | in-cond0.5k5 -0.088, co-occurrence -0.060, in-direct +0.040 | - |
| 생고무 → 고무 | 96.5 | 95.0 | 0.567 → 0.471 | in-cond0.5k5 -0.101, fastText +0.057, co-occurrence -0.052 | - |
| 고무나무 → 고무 | 97.5 | 97.0 | 0.668 → 0.600 | in-cond0.5k5 -0.115, cloze-0.5 +0.086, co-occurrence -0.068 | - |
| 탄성 → 고무 | 94.5 | 87.5 | 0.458 → 0.341 | in-cond0.5k5 -0.092, co-occurrence -0.064, fastText +0.046 | - |
| 타이어 → 고무 | 93.0 | 87.5 | 0.438 → 0.338 | in-cond0.5k5 -0.096, co-occurrence -0.070, cloze-0.5 +0.038 | 92.0 → 86.0 |
| 활 → 양궁 | 93.5 | 94.0 | 0.445 → 0.450 | cloze-0.5 +0.068, in-cond0.5k5 -0.061, co-occurrence -0.047 | 94.0 → 95.0 |
| 화살 → 양궁 | 87.0 | 86.5 | 0.329 → 0.327 | in-cond0.5k5 -0.046, cloze-0.5 +0.045, fastText +0.037 | 89.0 → 90.5 |
| 농구 → 양궁 | 95.0 | 95.0 | 0.474 → 0.490 | cloze-0.5 +0.081, fastText +0.065, in-cond0.5k5 -0.059 | 94.5 → 93.0 |
| 탁구 → 양궁 | 95.0 | 95.0 | 0.484 → 0.495 | cloze-0.5 +0.075, fastText +0.075, in-cond0.5k5 -0.072 | 95.0 → 94.0 |
| 석궁 → 양궁 | 85.0 | 88.0 | 0.295 → 0.346 | cloze-0.5 +0.090, in-cond0.5k5 -0.051, fastText +0.037 | - |
| 주몽 → 양궁 | 52.5 | 69.5 | 0.140 → 0.197 | cloze-0.5 +0.043, fastText +0.028, definition -0.014 | - |
| 국궁 → 양궁 | 95.5 | 96.5 | 0.500 → 0.565 | cloze-0.5 +0.106, in-cond0.5k5 -0.101, fastText +0.078 | - |
| 주몽 → 활 | 89.0 | 85.0 | 0.360 → 0.300 | in-cond0.5k5 -0.079, co-occurrence -0.054, in-direct +0.043 | - |

The candidate takes most of the weight off `in-cond0.5k5` and all of it off `co-occurrence`, and gives more to the masked-word and vector signals. The rubber clues lose more from the first two than they regain. The curve is unchanged, so lower similarities read as lower percentages.

## Inspected benchmarks (GAMES-30)

Reporting only: these sets were seen before and are not independent evidence. Agreement is the share of pairs ordered as people ordered them, with a 95% cluster interval.

| set | pairs | v2 | candidate | pairs worse / better |
| --- | ---: | --- | --- | --- |
| Korean adult first responses | 168 (14 cues) | 66.4% [58.7–76.4] | 66.4% [57.3–76.6] | 8 / 5 |
| Korean child first responses (Park) | 166 (14 cues) | 85.5% [78.2–93.2] | 85.8% [78.8–93.2] | 3 / 3 |
| Korean child first responses (1992) | 103 (28 cues) | 65.0% [53.8–75.6] | 67.0% [55.0–78.0] | 6 / 8 |
| Korean prompted ratings | 99 (4 words) | 70.7% [63.0–79.1] | 70.2% [64.4–77.5] | 9 / 6 |
| translated reciprocal pairs, both directions | 29 (23 clusters) | 72.4% [59.7–84.0] | 74.1% [62.1–85.4] | 3 / 4 |
| everyday orderings reversed | 67 of 80 | 0 (2 ties) | 1 (2 ties) | |
| Korean WS-353, Spearman | 135 of 353 | 0.736 | 0.739 | |

| broadcast clues | v2 | candidate |
| --- | --- | --- |
| held out, 10 of 20 readable: 95% missed / premature | 4 of 5 / 0 of 5 | 4 of 5 / 0 of 5 |
| held out: mean error, all / ordinary clues | 10.19 / 13.58 | 13.16 / 16.92 |
| held out: error below 60% | unmeasured (no clue) | unmeasured |
| fitting set, 28 of 55 readable: 95% missed / premature | 7 of 13 / 1 of 15 | 7 of 13 / 0 of 15 |
| fitting set: mean error, all / ordinary / below 60% (3 clues) | 11.73 / 18.47 / 31.33 | 12.03 / 17.87 / 33.33 |

## Seeded play, the same seeds on both editions

400 matches per level, seed 429000 (not used to tune anything), step 3, four seats. Each edition deals its own dealable answers, so the deals differ. These are simulated estimates; no human play was measured.

**Bot level** (`simulate.ts word-compass`, average relative rank against the reference player, target 50% at `normal`):

| level | v2 | candidate |
| --- | --- | --- |
| beginner | 0.0% [0.0–0.0] | 0.2% [0.0–0.4] |
| easy | 0.3% [0.0–0.7] | 0.2% [0.0–0.3] |
| normal | 48.8% [45.4–52.1] | 51.0% [47.8–54.3] |
| hard | 89.3% [87.8–90.7] | 87.7% [86.3–89.2] |
| expert | 89.3% [87.8–90.7] | 87.7% [86.3–89.2] |

**Hint pace** (`word-hints.ts`, computers in all four seats). A stage ends on a hint of 95% (transition) or on the automatic closest word.

| level | v2: stages, hints [95%], transition / automatic | candidate |
| --- | --- | --- |
| beginner | 7,745, 3.17 [3.16–3.19], 99.8% / 0.2% | 7,856, 3.19 [3.17–3.20], 99.5% / 0.5% |
| easy | 6,915, 2.26 [2.24–2.27], 99.9% / 0.1% | 7,029, 2.28 [2.26–2.30], 99.5% / 0.5% |
| normal | 3,226, 1.99 [1.99–2.00], 100% / 0% | 3,221, 1.99 [1.99–2.00], 100% / 0% |
| hard, expert | 4,213, 1.00, 100% / 0% | 3,820, 1.00, 100% / 0% |

**Deals.** The engine's own deal rule finds exactly the answers the full scan finds. Six consecutive deals of one room give 180 different words in both editions.

## The candidate, for T430

| what | value |
| --- | --- |
| build key | `162d1942c36697c9be43177522dc3dae5dc7724c62366863d54cbdbd37dd17b3` |
| edition manifest SHA-256 | `129369b7c06835bfa31cdab7d811380d9ea2d66642e84b559c57174a94fd9246` |
| table SHA-256 | `455014330ed2e8ad4b3154bf93aa82f963bc75bc76e9cc6b560d563ef8e5a900` |
| scores SHA-256 | `d1380b915e051aee860f99892af37c59a4f0211ca4a8c643f66a3a79faa47d5f` |
| profile `association-profile.json` SHA-256 | `4a858cec478f056f17981f5ccc43ef90af9930374cc8ec27c5692e3462bda7dc` |
| build | 44 min 29 s wall clock, 5.5 GB peak memory; Python 3.10, NumPy 1.26.4, SciPy 1.15.3 |

The JSON holds every input digest, the five shard digests, both tables' identities, and the digests of the cases, orderings, scripts and evidence files.

**Where it is.** The shards are not committed. They are in the ignored folder `.tmp/t429/work/162d1942c36697c9` of the worktree `start-hw16-afeeccab` (975 MB), with the evidence files and fitting pairs one level up.

- **Verify:** `python3 score_shards.py verify <that folder>/editions/expanded-2012-v3`, then compare `scores.manifest.json` with the manifest digest above. `decide` below does both.
- **Recreate:** run the candidate build of the [data README](README.md#candidate-edition-from-a-frozen-offline-profile-t428) with the same inputs. Unchanged code, packages and inputs give the same key. The vectors, dictionary, text and masked-word cache are local, uncommitted files in temporary folders; the cache alone takes about 8 GPU hours to make again.

## Repeat the comparison

From this folder, with `<build>` the folder named by the key:

```sh
python3 association_report.py tables --build <build> --out tables.json --observed observed-associations.sqlite --ws353 ws353.csv
python3 association_check.py report --baseline editions/expanded-2012-v2 --candidate <build>/editions/expanded-2012-v3 \
    --fitted fitted-pairs.tsv.gz --observed observed-associations.sqlite --ws353 ws353.csv --out check.json
python3 association_report.py evidence <the source flags of build.py> --candidate-profile ../../../word-similarity/association-profile.json --out evidence.json
python3 association_report.py play --build <build> --tree <empty folder> --out play.json
python3 association_report.py decide --build <build> --tables tables.json --check check.json --evidence evidence.json \
    --play play.json --out association-results.json      # exit 0 pass, 1 fail, 3 insufficient evidence
python3 -m unittest test_association_report
```

## Another trial

A new candidate is needed: this one fails on measured conditions, whatever the human test would say. A trial also needs the 48 judgements ([blind sheet](association-check.md#collect-the-judgements)). No label exists and no frozen comparison was scored, so the sealed test is still unused. The public examples and benchmarks above have been read for this profile and the trial's variants, and remain diagnostics only.
