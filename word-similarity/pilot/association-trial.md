# Statistical and trained association scores on unseen development answers

`association_trial.py` compares three ways to weigh the library's evidence, on answers that were not fitted. Run on
2026-12-16. **The game's default and `profile.json` are unchanged.** The chosen candidate is
[`../association-profile.json`](../association-profile.json), for a full trial only.

**Short answer.** Weights fitted to the pilot's labels order unseen pairs better than the shipped statistics (0.932
against 0.897). The new association channels add little on top of the refit. **The candidate is not ready for the
game:** it fails the public reference cases, reverses one everyday ordering and leaves far fewer hints at 95% or more.

## Run

From the library folder. `cloze` and `report` need a GPU with torch and transformers; the whole run also needs NumPy,
SciPy and PyArrow. Nothing is downloaded and no paid service or teacher model is called.

```sh
python3 -m pilot.association_trial all --inputs inputs.json --work <empty folder>
python3 -m unittest pilot.test_association_trial     # 15 checks, invented words, under a second
```

`inputs.json` names the files outside the library. The profile records their SHA-256 under `trial.input_sha256`, and
the graphs, sentence lists and masked-word table are checked against the pins before the profile is written.

| key | what it names |
| --- | --- |
| `vectors` | the unit vectors of the 165,038 reference nouns, as a pickled dictionary in vocabulary order |
| `reference` | the game's `association.json.gz`, whose `words` give the reference order |
| `noun_folder` | the MeCab-Ko-Dic `seed` folder at the commit in the library README |
| `dictionary`, `corpus` | the Korean Basic Dictionary ZIP and the three Wikipedia parquet shards |
| `article_terms`, `glosses` | the pickled outputs of `article_terms` (three parts) and `encode_glosses` |
| `prepared` | the folder with `evidence-*.sqlite` and `graphs/` (`source-versions.json`) |
| `cloze_cache`, `cloze_model` | the pinned masked-word table and the KLUE RoBERTa base folder |
| `answers`, `edition` | the game's answer list and the published `expanded-2012-v2` folder |
| `cases`, `orderings`, `broadcast`, `ws353`, `observed` | the frozen and inspected sets, read to exclude them and, after the choice, to report |

On this machine the sources were found in local caches of the earlier research: the prepared files in commit
`60f0f56f` (branch `research/hidden-word-20261209`, folder `research/hidden-word/data`), and the vectors, dictionary,
text, article terms, gloss vectors and masked-word table in the ignored `.local` folder of that research worktree.
**Those ignored caches are in no commit.** If the worktree is removed, they have to be rebuilt.

A second run of the whole command from those caches into an empty folder gave a byte-identical profile, the same
development figures and the same report. No input of this trial was missing. Still missing for a verdict: the human
judgements of the 48 frozen comparisons. The trial and its reproduction took 56 of the 60 minutes allowed.

## Split

The pilot's `train` rows only. Removed first: the 48 frozen targets and the 3 public ones (on either side of a row),
every target of the orderings, the broadcast clues, WS-353 and the survey file, and every pair of those sets in both
directions. The pilot's `test` split is not used. 34,700 of 43,647 rows stay, over 3,872 targets. Then whole targets
are drawn with seed 427:

| part | targets | labelled pairs | use |
| --- | ---: | ---: | --- |
| fit | 1,500 (457 game answers) | 12,682 | the only labels that train a weight |
| development | 300 game answers | 4,202, plus 10 unlabelled controls each | compare and choose |
| reverse | 68 | 97 | the other direction of development pairs; never fitted |

`check_split` refuses a reserved target or pair before any fit. The comparison script of the game, run with the used
pairs as `--fitted`, finds no overlap with any frozen or inspected set. No human judgement was fitted or used to choose.

## Candidates

- **shipped**: `profile.json`.
- **shared**: no labels. Each new channel takes the mean weight of the 14 shipped components, then all weights are
  scaled to total 1.
- **trained**: non-negative weights from a pairwise logistic ranking model, over preferences within a target where
  both teachers differ by 10 points or more. Each target counts once. A ridge toward the shared weights, 0.0003, was
  chosen by five folds of the fitting targets.

`no-direct` drops `in-direct` and `in-role`, `no-indirect` drops `in-bridge`, `no-new` drops all three. All candidates
use the shipped signal and channel tables and the shipped curve. The tables of the new channels come from whole columns
of 100 fitting targets without labels.

## Development results

Agreement is the share of a target's teacher preferences that the displayed score puts in order (a tie counts half),
averaged over the 300 targets. The interval resamples whole targets. rho is Spearman's correlation with the teachers'
mean. A **rival** is a pair both teachers score 50 or less whose hint shares a syllable with the target or lies close to
it in the vectors (466 pairs). A **control** is an unlabelled familiar word (3,000). **Weak** pairs are 30 or less from
both teachers (1,827), **strong** ones 80 or more (766). "Above strong" is how often such a hint outscores a strong one.

| candidate | agreement | change from shipped [95%] | rho | rival above strong | control above strong | rival / control / weak at 95% | strong at 95% | reversed wrong of 7 |
|---|---:|---|---:|---:|---:|---|---:|---:|
| shipped | 0.8972 | - | 0.780 | 3.1% | 0.3% | 1.3 / 0.1 / 0.2% | 41.1% | 2 |
| shared all | 0.9016 | +0.0044 [+0.002, +0.006] | 0.787 | 2.2% | 0.2% | 0.0 / 0.0 / 0.0% | 29.5% | 0 |
| shared no-direct | 0.8996 | +0.0024 [+0.001, +0.004] | 0.785 | 2.9% | 0.2% | 1.3 / 0.1 / 0.2% | 41.6% | 0 |
| shared no-indirect | 0.8988 | +0.0017 [+0.001, +0.003] | 0.782 | 2.6% | 0.3% | 0.0 / 0.0 / 0.0% | 27.4% | 2 |
| trained all | 0.9319 | +0.0347 [+0.028, +0.041] | 0.842 | 2.0% | 0.1% | 0.0 / 0.0 / 0.0% | 31.6% | 1 |
| trained no-direct | 0.9307 | +0.0336 [+0.027, +0.040] | 0.841 | 2.4% | 0.1% | 0.2 / 0.0 / 0.0% | 40.0% | 2 |
| **trained no-indirect** | **0.9320** | +0.0349 [+0.029, +0.041] | 0.842 | 2.5% | 0.1% | 0.0 / 0.0 / 0.0% | 30.0% | 2 |
| trained no-new | 0.9309 | +0.0337 [+0.027, +0.040] | 0.840 | 2.6% | 0.1% | 0.2 / 0.0 / 0.0% | 38.0% | 2 |

- **Ablations.** Without labels, the direct and indirect channels each help a little. After the refit they hardly
  matter: `trained no-new` is 0.0011 below the chosen one [0.000, 0.002], and dropping the indirect channel changes
  nothing (`trained all` -0.0001 [-0.001, +0.001]). Most of the gain is the refit of the old components.
- **Reversed pairs.** Only 7 pairs are labelled in both directions with a clear teacher preference. That is too few
  to compare candidates.

## The choice

Highest development agreement, then fewer weak and control hints at 95%, then fewer channels: **trained no-indirect**.
It is a statistical tie with `trained all` and cheaper, because it needs no path search.

| feature | shipped | shared all | trained all | chosen |
|---|---:|---:|---:|---:|
| fastText | 0.067 | 0.055 | 0.146 | 0.148 |
| co-occurrence | 0.075 | 0.062 | 0.000 | 0.000 |
| shared articles | 0.070 | 0.058 | 0.081 | 0.080 |
| indirect concept | 0.065 | 0.053 | 0.065 | 0.067 |
| compound head | 0.058 | 0.048 | 0.054 | 0.055 |
| gloss | 0.077 | 0.063 | 0.059 | 0.062 |
| definition | 0.070 | 0.057 | 0.010 | 0.017 |
| relation | 0.068 | 0.056 | 0.050 | 0.051 |
| anchor | 0.051 | 0.042 | 0.023 | 0.022 |
| in-cond0.5k5 | 0.176 | 0.145 | 0.051 | 0.053 |
| in-walk2 | 0.067 | 0.055 | 0.054 | 0.066 |
| in-wikilinks | 0.006 | 0.005 | 0.010 | 0.011 |
| in-linkwalk | 0.036 | 0.030 | 0.041 | 0.042 |
| cloze-0.5 | 0.116 | 0.095 | 0.219 | 0.224 |
| in-direct | - | 0.059 | 0.046 | 0.047 |
| in-role | - | 0.059 | 0.053 | 0.056 |
| in-bridge | - | 0.059 | 0.038 | - |

The profile's `trial` entry holds the feature order, scaling, weights, seed, input digests and command. A second fit
gave the same weights to the last digit.

**Reload.** The library loaded the profile and scored the whole column of the 58 development answers that the pinned
masked-word table covers: 0 of 1,424 sampled cells differ from the trial's scores. With the same sources the shipped
profile reproduces the published `expanded-2012-v2` in all 9,572,146 compared cells.

## Inspected sets, read after the choice

For reporting only. They did not enter a fit or the choice, and they are not independent evidence. The frozen
comparisons were not scored.

| | shipped | shared all | trained all | chosen |
|---|---|---|---|---|
| everyday orderings reversed, of 72 | 콩: 검은콩 90.5 < 소금 91.0 (not an answer) | none | 도마: 칼 77.0 < 접시 85.0 | 도마: 칼 75.0 < 접시 85.0 |
| broadcast clues, mean error in points (72) | 10.32 | 11.3 | 11.53 | 11.58 |
| broadcast 95% reached / premature | 10/29 / 1/43 | 10/29 / 0/43 | 10/29 / 0/43 | 9/29 / 0/43 |
| WS-353 Korean, rho (325) | 0.744 | 0.752 | 0.778 | 0.777 |
| 활 → 양궁 | 93.5 | 91.5 | 93.0 | 94.0 |
| 화살 → 양궁 | 87.0 | 85.0 | 87.5 | 86.5 |
| 농구 → 양궁 | 95.0 | 92.0 | 95.0 | 95.0 |
| 탁구 → 양궁 | 95.0 | 92.5 | 95.5 | 95.0 |
| 석궁 → 양궁 | 85.0 | 82.0 | 87.5 | 88.0 |
| 주몽 → 양궁 | 52.5 | 56.5 | 77.0 | 69.5 |
| 국궁 → 양궁 | 95.5 | 95.5 | 96.5 | 96.5 |
| 주몽 → 활 | 89.0 | 88.0 | 85.0 | 85.0 |
| 천연고무 → 고무 | 92.5 | 94.5 | 94.0 | 92.5 |
| 플라스틱 → 고무 | 95.5 | 94.0 | 93.0 | 93.0 |
| 라텍스 → 고무 | 95.0 | 95.0 | 92.0 | 91.0 |
| 탄력 → 고무 | 95.0 | 95.0 | 90.5 | 90.5 |
| 생고무 → 고무 | 96.5 | 96.5 | 95.0 | 95.0 |
| 고무나무 → 고무 | 97.5 | 97.0 | 97.0 | 97.0 |
| 탄성 → 고무 | 94.5 | 92.0 | 88.5 | 87.5 |
| 타이어 → 고무 | 93.0 | 91.0 | 88.5 | 87.5 |

- **The chosen candidate fails the public reference cases.** 활 (94.0) and 화살 (86.5) do not beat 농구 and 탁구 (both
  95.0), 화살 falls, and 천연고무 does not rise and stays below 플라스틱. `shared all` passes the rubber case only.
- **It reverses one ordering on a game answer**, 도마. The shipped profile's one reversal is on 콩, which is not an
  answer of the edition. The game requires zero reversals.
- The shipped curve was fitted to the broadcast clues, so that row favours it. The teachers may have met WS-353.

## Cost

Measured on 12 cores and one RTX 2080 Ti.

| step | time |
| --- | --- |
| this trial: split, sentence counts (3 processes), masked words, features (8 processes), fits, reload | 22 s, 8.4 min, 64 s, 2 min, 1 min, 2 min |
| sources with the association lexicon | 57 s once |
| one column, one process | 0.33 s median, 0.75 s at most |
| all 2,012 columns, one process, projected | about 11 min, plus one sentence count of about 9 min |
| one new masked-word row (165,038 hints) | 19.5 s |
| masked-word rows of the 1,512 answers beyond the pinned 500, projected | about 8 hours, unless the current edition's rows are at hand |

The full table is 165,038 × 2,012 bytes, 332 MB. Masked-word values computed here equal the pinned table's to half-float
rounding (312 pairs, median difference 0, at most 0.023).

## Limits

- **The labels are two language models' scores, not people's.** A trained model agreeing better with its own teachers
  on new targets shows that it generalizes, not that it matches Korean speakers. T429 needs the 48 human judgements.
- **Agreement is only about order.** The displayed score sits far above the teachers' scale: the chosen candidate
  minus the teachers' mean is +23.7 points, 95% limits of agreement -17.1 to +64.4 (shipped +25.5, -23.4 to +74.4).
- **Fewer qualifying hints.** Over the 58 reloaded answers the median number of words at 95% or more falls from 7 to
  3, and the answers with fewer than five rise from 22 to 37. A game deals only answers with five. The curve was kept
  as asked, so the lower similarities of the new weights read as lower percentages.
- **The development targets are a sample** of the game answers that the pilot labelled for training, drawn from the
  shipped table's own scores and word vectors. The share of rivals and controls depends on that drawing.
- The build of the game does not yet pass a lexicon, so it cannot score a profile that names `in-direct` or `in-role`.
