# Hidden Word association data

This folder holds the game's side of Hidden Word: the answers, the clues, the built score tables and the scripts that build and check them. The scoring algorithm, its coefficients and its sources are in the library [`word-similarity`](../../../word-similarity/README.md) at the repository root. The scripts here find it through `library.py`, so there is nothing to install beyond the packages in `word-similarity/requirements.txt`.

The answer pool in `answers.txt` lists 2,112 distinct envelope answers: the original 500 in their stable order, then 1,512 curated everyday nouns, then 100 reviewed answers (T439). The 100 have columns only in `editions/expanded-2112-v2-tenths` ([below](#the-2112-answer-edition-expanded-2112-v2-tenths-t441)), the edition new games use. `scores.bin` and `association.json.gz` hold the original 500 answer columns, which only games dealt before the switch still play. That edition holds all 2,112 columns in steps of 0.1 and 68,234 more hint words (see Score shards and [Selected release](#selected-release-expanded-2112-v2-tenths-t444)). The builder reads the full Korean fastText vocabulary and keeps the 165,038 supported common and proper nouns listed by MeCab-Ko-Dic. When a noun lacks a vector and appears as a marked constituent of compounds with vectors, the builder averages those compound vectors. The constituent `차렵` uses the vector for `차렵이불`.

`association.json.gz` stores the vocabulary, each answer's closest hints, and a separate ranked shortlist for computer presenters. The builder stores each half-point percentage as a byte from 0 to 200 in `scores.bin`. The server reads each hint's row on demand and reuses a fixed set of buffers; the matrix is never resident whole.

## Score shards

The matrix has one row per supported hint word and one cell per answer, in the order of `association.json.gz` (`words` and the keys of `answers`). Column order is part of the format. The original edition is the contiguous `scores.bin` (500 columns, 82,519,000 bytes). A larger matrix is an edition folder written by `score_shards.py`:

```text
editions/<id>/association.json.gz   the table the rows belong to
editions/<id>/scores-0000.bin …     raw rows [first, first + rows), no header, uneven lengths allowed
editions/<id>/scores.manifest.json  written last; no manifest, no edition
```

A shard is strictly smaller than 64 MiB (`rows = (64 MiB − 1) // width`, so 33,354 rows of one-byte cells at a width of 2,012) and so is far from the repository host's 100 MiB limit. The manifest records the format and version, the edition id, the rows, width and total bytes, SHA-256 digests of the vocabulary order, the answer order and the table file, and per shard its first row, row count, file name, byte size and SHA-256. The writer fills a temporary sibling folder, writes the manifest last and renames the folder into place; an existing edition is never replaced.

**Expected size for 165,038 × 2,012:** 332,056,456 raw bytes in 5 shards, four of 67,108,248 bytes (33,354 rows) and one of 31,622 rows, 63,623,464 bytes, plus the 1–2 MB table. Run `score_shards.py size --rows 165038 --width 2012` for the figure.

**Two layouts.** The manifest's `version` names the score cell, and the readers take it from there:

| version | cell | extra manifest fields | score |
|---|---|---|---|
| 1 | one byte, 0–200 | none | half points, cell / 2 |
| 2 | two bytes, little-endian, 0–1000 | `"cell": "u16le"`, `"steps": 10` | tenths of a point, cell / 10 |

In version 2 `bytes`, in total and per shard, is rows × width × 2, so a shard holds `(64 MiB − 1) // (width × 2)` rows. `shard --cell u16` makes one from a contiguous `scores.bin` of two-byte cells. The contiguous `scores.bin` that the server opens without a manifest is always one byte a cell. **Expected size for 165,038 × 2,012 in version 2:** 664,112,912 raw bytes in 10 shards of at most 16,677 rows (67,108,248 bytes); `size --cell u16` prints it.

```sh
python3 apps/server/word-data/score_shards.py shard --data <folder with scores.bin> --out apps/server/word-data/editions/<id> --edition <id>   # --cell u16 for two-byte tenths
python3 apps/server/word-data/score_shards.py verify apps/server/word-data/editions/<id>   # sizes, digests, no stray or missing shard
python3 apps/server/word-data/score_shards.py check-sizes apps/server/word-data --tracked   # fails on any tracked file of 100 MiB or more
python3 apps/server/word-data/score_shards.py selftest
```

`openWordData(dir)` in `src/match/word-data.ts` reads either form: the manifest and shards when `scores.manifest.json` is there, else `scores.bin`. Both answer `byte(hint, column)` with the raw cell, and `steps` with the cells per point, synchronously, from a 128-row cache over open file handles. It checks the table's vocabulary and column order against the manifest, every shard's size and, unless told not to, its checksum while opening (measured: 82 MB in about 0.25 s, so about 1 s for 330 MB). A truncated, missing, reordered or foreign shard stops the open with every handle closed, and a failed row read leaves its cache slot empty.

Local development, the packaged server and the container share this layout: `pnpm stage:data` copies the table, `scores.bin`, `editions/` and the licenses into `dist/word-data`, and the api image's existing `COPY dist` carries them. `source-versions.json` travels with them for the attribution of the derived data (CC BY-SA 3.0, below). It is a copy of the library's file, kept here because the api image is built from `apps/server` and `packages/` alone. The directional build refuses to start when the two differ, so a new table ships with the record of its own sources.

## How clues are scored

The broadcast describes meaning overlap, co-occurrence and relationships. Its exact model and coefficients are unverified. This implementation estimates them from published clues. [Broadcast scoring evidence](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261203-hidword.md)

The library's README explains the signals, the channels, the closest sense and the curve. `build.py` takes each answer's column from the library's `Scorer`, with the profile that ships there. The game adds only this: the exact answer scores 100%, and a hint at 95% or more starts guessing.

The rest of this section describes the original 500-answer table, made from the nine meaning signals alone. One non-decreasing curve turns the similarity S into the percentage. There is no transition gate, cap, penalty, per-clue correction or reviewed-clue floor, so the number of hints at 95% or more differs per answer (least 0, median 2, most 56; 59 of the 500 answers have none).

The weights and the curve are fitted together on the 54 scoreable broadcast clues, with weights bounded at 0 and a ridge toward equal weights chosen by whole-answer held-out error. The fit sees no single clue's correction. The 54 clues cannot tell the nine weights apart, so they stay near equal (0.085 to 0.128).

Computer presenters draw from familiar dictionary nouns, envelope words, and transparent compounds in the answer's definition. The shortlist favors concrete characteristics and words associated with the intended dictionary sense. Related envelope words help distinguish meanings such as 북 the instrument and 북 as a direction. Later hints also favor words whose scores narrow the plausible answers given the clues already shown. [Reviewed clues](reviewed-clues.tsv) raise a word's relevance as a presenter hint only and never a score.

## Checks

Run the byte check before and after any change to the scoring code. It needs NumPy and SciPy, no download, and takes a few seconds.

```sh
python3 apps/server/word-data/golden_check.py              # exits 1 when a score byte or a ranked list changed
python3 apps/server/word-data/golden_check.py --selftest   # also alters a weight, a table value and a display boundary, and must catch each
```

It writes the library's made-up language of 384 words in the formats the build reads and takes it through the real scoring path: the nine signals, the closest sense, the five directional channels, the similarity, the display scale, the closest words, the presenters' hints and the fit. `golden.json` holds only digests of bytes and ranked lists, because raw similarities differ in their last digits between NumPy versions. The sentence encoder and the masked-word model are replaced by fixed numbers, so a change inside those two models is not seen. Record new digests with `--write` only when a score change is intended.

`evaluate_direction.py` measures a finished table against human judgements. Its measures (rank correlation, agreement with choices, mean absolute error) come from the library's `evaluate.py`. The script adds the game's table layout, the rules that turn each published set into pairs, and the 95% counts. To compare two coefficient profiles without the game, use the library's command; its README shows how.

The build prints three checks.

1. Orderings. `orderings.tsv` holds 80 pairs a typical person ranks without hesitation, written before the first fit and never used to fit. 72 are scoreable and 6 flip: 콩 검은콩 < 소금, 상어 백상아리 < 바다, 도마 칼 < 접시, 침대 이불 < 소파, 수박 여름 < 겨울, 생선 고등어 < 닭. No word rule corrects them.
2. Korean WS-353. Spearman correlation of S with the human scores is 0.687 on 325 of 353 pairs (fastText alone 0.631, BGE-M3 0.582, e5-small 0.416). The Korean translation of WS-353 is not committed: its source and license were not confirmed, so the build takes it as `--benchmark ws353.csv` (columns `word 1`, `word 2`, `kor_score`) like its other external inputs.
3. Broadcast transitions. The 55 transcribed clues contain 21 scores of at least 95%, and 딱딱함 falls outside the noun vocabulary. Whole answer groups are held out. [Episode 11 captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E11.en.html) · [Korean practice examples](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/5일차)

| Validation on 16 answer groups | High clues reaching 95% | Premature transitions | Error below 95% | Error below 60% |
| --- | ---: | ---: | ---: | ---: |
| r33 previous model, held-out answers | 20/21 | 11/33 | 8.74 pp | 2.60 pp |
| r33 balanced model, held-out answers | 16/21 | 3/33 | 7.26 pp | 1.90 pp |
| r33 balanced model, fitted to all observations | 17/21 | 3/33 | 6.64 pp | 1.40 pp |
| This build, held-out answers | 3/21 | 2/33 | 17.19 pp | 36.32 pp |
| This build, fitted to all observations | 3/21 | 0/33 | 14.78 pp | 33.80 pp |

Both error columns are mean absolute error, and the below-60% column has five observations. The curve is the closest non-decreasing fit, so it stays low at the top where S ranks the broadcast clues loosely. Dropping the gates, caps and per-clue corrections costs the earlier fit's agreement with the broadcast; the orderings follow closeness instead (GAMES-16). 파리 scores 프랑스 94.0%, 런던 89.0%, 영국 83.5% and 이탈리아 83.0%.

The derived association data is provided under CC BY-SA 3.0. [License](https://creativecommons.org/licenses/by-sa/3.0/) The library's README lists the vectors, dictionaries, Wikipedia text and models it comes from. The noun list is from MeCab-Ko-Dic. [License](LICENSE-MeCab-Ko-Dic)

To rebuild, install `word-similarity/requirements-build.txt`. Provide the Korean `cc.ko.300.vec.gz` text model and MeCab-Ko-Dic seed files in this order, plus the dictionary ZIP, the Wikipedia shards and, for the WS-353 check, the benchmark CSV.

```sh
python3 apps/server/word-data/build.py cc.ko.300.vec.gz \
  NNG.csv Foreign.csv NNP.csv Group.csv Place.csv Wikipedia.csv Person.csv \
  --dictionary krdict.zip --corpus wiki/*.parquet \
  --gloss-model model_qint8_avx512_vnni.onnx --gloss-tokenizer tokenizer.json \
  --benchmark ws353.csv
```

## Offline dictionary and directional evidence

The library can show why two words are close. Its README describes the index and the sources. This table's word list is the reference vocabulary, so pass it when building the index:

```sh
cd word-similarity
python3 -m word_similarity.sources import --inputs <prepared dir> --vocabulary ../apps/server/word-data/association.json.gz --out <index dir>
python3 -m word_similarity.evidence lookup --index <index dir>/index.sqlite --inputs <prepared dir> 프랑스 파리
```

## Answer catalogue

`python3 apps/server/word-data/validate-answers.py [--list-problems]` checks the catalogue and exits 1 on an error. It counts normalized forms once (Unicode NFC, spaces removed, homonyms as one string), keeps the first 500 equal to the shipped answers and the first 2,012 in their words and order, requires every answer in the 165,038-word noun vocabulary (the row a typed hint of that exact word reaches), and requires every added answer to have a row in `reviewed-clues.tsv` with an opening and a decisive column of at least one supported noun each and three in all. Clue words that repeat the answer or fall outside the vocabulary are listed as bot-clue candidates; the check lists none now. `reviewed-clues.tsv` only raises a word's relevance as a presenter hint and never a score. A rank-only or hint-only word is not an answer.

Added answers by category (1,512), each line of `answers.txt` holding twelve words of one category in the order below:

| category | added |
| --- | ---: |
| 음식과 요리 | 137 |
| 채소와 과일과 재료 | 129 |
| 집과 생활용품 | 126 |
| 옷과 몸과 건강 | 144 |
| 장소와 일과 직업 | 147 |
| 여가와 운동과 놀이 | 126 |
| 자연과 동물과 식물 | 124 |
| 식물과 날씨와 계절 | 93 |
| 교통과 여행 | 93 |
| 학교와 기술과 돈과 매체 | 107 |
| 행사와 사람과 생활 행동 | 139 |
| 음악과 색과 모양과 그릇 | 65 |
| 그 밖의 일상 사물 | 82 |

Review: every 17th word of each category was read for familiarity and a natural clue (예: 김치 호떡 필통 생일 미용실 마라톤 하늘 여행). Tokenization fragments, specialist terms, spelling variants and non-nouns (the first candidate pass removed 232 duplicates or words outside the vocabulary, and a weeding pass removed awkward compounds) did not count toward the total. The clues are authored for the answer's intended sense and were filtered to supported nouns; the dictionary-gloss evidence of `bot_clues.py` needs the build inputs and is not run here, so T271 checks the generated table.

Reviewed answers added after those (100, T439), by the subjects of the record:

| subject | added | answers |
| --- | ---: | --- |
| 음식 | 18 | 음식 고기 과일 양념 채소 빵 밥 튀김 술 식사 콩 반찬 찌개 음료 곡물 단맛 반죽 향신료 |
| 생활 | 12 | 돈 옷 전기 주식 그릇 선거 수업 문제 전화 화면 우편 쓰레기 |
| 자연 | 12 | 동물 물 식물 꽃 곤충 세균 금속 태양계 바닷물 가축 불 공룡 |
| 장소 | 11 | 건물 집 유럽 대학 아시아 길 가게 서울 방 초등학교 농촌 |
| 문화 | 11 | 책 그림 노래 현악기 타악기 공연 춤 한글 글씨 미술 반주 |
| 운동 | 9 | 경기 투수 홈런 올림픽 운동 우승 선수 골키퍼 슛 |
| 사람 | 8 | 어머니 아버지 가족 동생 경찰 부모 결혼 부부 |
| 교통 | 6 | 엔진 비행기 선박 승용차 대중교통 항공사 |
| 시간 | 5 | 시간 아침 일요일 공휴일 음력 |
| 신체 | 5 | 머리 혈액 몸 얼굴 치아 |
| 감정 | 3 | 마음 사랑 감정 |

They are the `reviewed` rows of [`261216-word-expansion.tsv`](../../../spec/reports/261216-word-expansion.tsv), appended to `answers.txt` in that file's order: eight lines of twelve and one of four, so unlike the 1,512 a line can mix subjects. Each had at least ten everyday qualifying hints among the hint words supported before the addition. The evidence is that TSV and, with ten examples an answer, [the word expansion record](../../../spec/ideation/done/word-expansion.md); `screen_answers.py record` checks one against the other ([Screening new answers](#screening-new-answers-t436)). Their `reviewed-clues.tsv` rows take three opening and three decisive words from those ten examples, none containing the answer.

The builds of the 2,012-answer editions described below read the 2,012-line `answers.txt` (SHA-256 `d393f714…6329ab`); to repeat one, take that file from commit `be7fbe65`.

## Building the 2,012-answer edition in partitions

The assembler checks the three study-table digests against the library's `profile.json`, each added row's vocabulary width, float32 type and finite values, and all 13 partition checksum manifests. It writes cloze-cache.manifest.json with the answer and base-table digests, model revision, graph and study pins, partition-manifest digests and assembled-file digests. The scoring build checks that provenance and the cache shape before using it.

T289's immutable release identifier is expanded-2012-v1. Its source identifiers are the ordered 2,012-answer list (answers.txt, SHA-256 d393f71449c5176354907be1f7012bdf5eeeafb75099def47f35b149166329ab), the pinned klue/roberta-base@02f94ba5e3fcb7e2a58a390b8639b0fac974a8da cloze model, the four graph digests, the original study score-table digests (scores.bin SHA-256 523d13a64a8bcb728c8dccb7c8767559ee4b74ae7777395e4790b451e0497d2c; association.json.gz SHA-256 99dd7c9965fb66bc2bf5677d4c03a00d0ab972363dd76a5630e129cee2c450f5), and the 13 partition manifests recorded in the assembled cache manifest. The builder checks both study-table digests and restores the original 500 score columns by answer name; it computes the other 1,512 columns from their own cloze rows. The release manifest records the final table, answer order and every shard digest. T272 owns release selection; this task does not switch the default.

The masked-word channel needs one KLUE RoBERTa row per added secret (165,038 hints). It is the long step: measured 261209 on one RTX 2080 Ti, 17.7 s per answer across three processes, with no throughput gain from sharing the GPU. Split the 1,512 added answers into 13 resumable partitions: parts 0–3 contain 117 rows each and parts 4–12 contain 116, or about 34–35 minutes per part at that measured rate. Run every part with the same pinned model, input set and shared output directory. `build.py cloze` writes one finished file per answer, so rerunning a part keeps completed per-answer rows and skips them; `--part k/13` selects one partition.

```sh
python3 apps/server/word-data/build.py cloze --model <pinned klue-roberta folder> --out <shared work>/cloze --part 0/13   # use the same --model and --out for parts 1/13 through 12/13; rerun a part to resume
python3 apps/server/word-data/build.py cloze-assemble --study <study work folder> --rows <shared work>/cloze --out <work>/cloze-cache
python3 apps/server/word-data/build.py <build inputs above> --directional <prepared dir> --cloze-cache <work>/cloze-cache --study-scores <study matrix>/scores.bin --study-association <study matrix>/association.json.gz --out <work>/scores
python3 apps/server/word-data/score_shards.py shard --data <work>/scores --out apps/server/word-data/editions/expanded-2012-v1 --edition expanded-2012-v1
```

`cloze-assemble` stops when any added row is missing. The original 500 rows come from the study's pinned table by answer name.

## Behavior of the expanded edition (T291)

Measured 261210 through the shipped reader (`openWordEditions`) on `expanded-2012-v1`, with no score floor or per-answer exception added.

Prior 500 answers against the selected reference (study table `scores.bin` 523d13a6…, `association.json.gz` 99dd7c9…): all 82,519,000 cells are equal, as are the 55 broadcast clue cells and the 70 reviewed-clue cells of those answers. The word list is equal and the answers are the same 500 in the same order. The `nearest` lists equal for 497 answers; for 호수, 불가사리 and 오르간 only the order of equal-score words from rank 452, 274 and 536 on differs, and the scores of every position are equal. `botHints` differ for 68 answers because the bot shortlist is rebuilt with the larger answer set; the scores of every word are unchanged.

Added 1,512 answers: each has exactly one 100% on its own row, so exact input starts guessing. Among non-exact words, 1,106 have a 95% or higher word (median best 95.5%) and 406 have none. In those 406 the hint limit of ten ends the hints and `nearest[0]`, the closest word, is added automatically at its own score (79.5% to 94.5%, never above 94.5%) and guessing starts; `editions/expanded-2012-v1-no95.tsv` lists each with its best non-exact score, that automatic hint, the best bot shortlist word and the scores of its decisive clues. Distribution of the best score for these 406: 79.5–84.5% 10, 85–89.5% 61, 90–94.5% 335 (197 of them at 94% or more). Of the 500 prior answers 63 also have no non-exact 95% word, as in the reference.

Clues (`reviewed-clues.tsv`, opening and decisive words): the best decisive clue reaches 95% for 314 of the 1,512 answers (median best 90.0%), the best opening clue for 405 (median 92.0%, for example 김치, 설렁탕, 잡채). Bot fallback: the shortlist holds a 95% word for 1,093 of the 1,512 answers; for 13 more a 95% word exists in the column but not in the shortlist. Where nothing reaches 95%, bot hints run to the limit and the automatic closest word follows. Worked examples: 김치 배추 96.5, 고춧가루 95, 반찬 96; 필통 연필 95, 지우개 94.5, 지퍼 87.5; 마라톤 육상 96, 대회 92.5, 거리 83.5; 미용실 머리 91.5, 파마 92, 샴푸 89.

## Reproduction and interruption recovery of the expanded build (T292)

Measured 261210 on one RTX 2080 Ti, 12 CPU threads, 31 GB RAM, with the same `build.py` and inputs as T271's partition 12/13 (116 answers, indexes 512–1,499 step 13 from 500+12). The Python of the run was the study environment with torch 2.6.0+cu124 and transformers 4.57.6 (Python 3.11; T271's manifest records 3.10, and the rows still came out byte-identical).

Inputs and edition: `answers.txt` SHA-256 d393f714…6329ab (2,012 answers); model folder `klue/roberta-base@02f94ba5…` as in `source.json` of the study inputs; study tables scores.bin 523d13a6… and association.json.gz 99dd7c99…; edition `expanded-2012-v1`, manifest SHA-256 98cce97c…ec9d8, 165,038 × 2,012, five shards, 336,378,251 bytes on disk (321 MiB). The repeat did not rebuild the edition: it re-derives one partition and compares it with the rows the edition was built from.

Repeat: `build.py cloze --model <study inputs/cloze> --out /tmp/t292/repeat --part 12/13`, run twice into one new output folder.

| step | result |
|---|---|
| run 1, stopped by `timeout -s INT` after 300 s | 14 rows finished, no `.partial` file left, peak RSS 1.46 GB |
| `cloze-assemble` on that folder | refused: `row 500 (김치) is not computed yet; rerun build.py cloze`; it writes no `cloze-cache.manifest.json`, so the scoring build has nothing to accept |
| run 2, same command | printed 102 rows, none of the 14 done rows; 32 min 47 s, peak RSS 1.52 GB; about 19 s per answer including a model load |
| result | 116 of 116 rows byte-identical (SHA-256 of every `.npy`) to T271's rows in `/tmp/t271/cloze/rows`; the 14 first-run rows have the same hashes before and after the resume; folder of 116 rows is 76,596,576 bytes; hash of the sorted files joined 47de8a5d…fb44 |

Peak memory is the process's resident set (CPU side, `/usr/bin/time -v`); GPU memory was not recorded. Whole build cost stays as measured in T289: the 13 partitions 7,632 s of GPU time for the first part, directional columns 4,816 s.

Local reader on `expanded-2012-v1` (`openWordData`, one Node process, 200,000 random byte reads, seed fixed; the page cache was not dropped because that needs privileges, so "cold" means a fresh process, not a cold disk): open with checksums 1,156 ms, 275 MB RSS; open without checksums 175 ms, 215 MB RSS. The first 2,000 reads took 5.5 ms and the same 2,000 again 4.1 ms; 200,000 random reads 377 ms (about 1.9 µs each). These ran while the GPU job used the machine.

A partial build cannot be read as a release:
- Rows are written to `<index>.partial` and renamed to `<index>.npy`, so a stopped run leaves only whole rows; assembling needs all 1,512 and all 13 partition manifests.
- A folder under `editions/` with shards but no `scores.manifest.json` is ignored by `openWordEditions` (fixture: half a shard, no manifest; only `legacy-500` opens).
- A folder with a manifest but a truncated shard refuses to open: `shard scores-0004.bin is 1000 bytes, expected 63623464`.
- `score_shards.py selftest` still passes: the writer builds in a temporary folder and renames it, and refuses an existing edition path.

## Release checks of the expanded edition (T272)

Measured 261210 on `expanded-2012-v1` through the shipped files, against the three 500-answer tables of the research branch `research/hidden-word-20261209` at `60f0f56f`: `baseline` is the committed `scores.bin` (SHA-256 68a74695…), `directional` is `models/direction` (5f7fe3c1…, the directional channels on the earlier curve), and `selected` is the table the expanded edition's first 500 columns equal (`models/difficulty`, 523d13a6…). `evaluate_direction.py compare` found 0 differing cells among the 82,519,000 cells those columns share with `models/difficulty`, so the reference rows are unchanged. No weight, curve or answer was changed or tuned in this task, and the hold-out sets were scored once with the rules written in `evaluate_direction.py`.

```sh
R=<research worktree>/research/hidden-word
python3 apps/server/word-data/evaluate_direction.py report --observed $R/data/observed-associations.sqlite \
  --holdout apps/server/word-data/broadcast-holdout.tsv --ws353 ws353.csv \
  --table baseline=apps/server/word-data --table directional=$R/models/direction \
  --table selected500=apps/server/word-data/editions/expanded-2012-v1@500 --table selected=apps/server/word-data/editions/expanded-2012-v1
python3 apps/server/word-data/evaluate_direction.py variety --table baseline=… --table directional=… --table selected500=…@500 --table selected=…
python3 apps/server/word-data/evaluate_direction.py compare --reference $R/models/difficulty --table apps/server/word-data/editions/expanded-2012-v1
WORD_EDITION=expanded-2012-v1 node packages/engine/calibration/simulate.ts word-compass --matches 400 --seed 1000
WORD_EDITION=expanded-2012-v1 node packages/engine/calibration/word-hints.ts --matches 400 --seed 5000 --levels beginner,easy,normal,hard,expert --seats 4
```

The raw outputs are `editions/expanded-2012-v1-heldout.json` and `editions/expanded-2012-v1-variety.json`.

### Held-out human association

A table can only answer the pairs whose secret is one of its answer columns, so each column below is scored on the pairs its own columns can read; `selected500` is the expanded edition read as its original bank and is the like-for-like column against the other two. `selected` adds the 1,512 new answers and so scores more pairs; its figures are not comparable with the 500-answer columns. Agreement is the share of the pairs ordered as the people ordered them, a tie counting half, with a 95% cluster-bootstrap interval; the clusters are cues (words for the ratings), so a few clusters make the interval a rough guide.

| held-out set (pair rule in `evaluate_direction.py`) | baseline | directional | selected500 | selected (2,012) |
| --- | --- | --- | --- | --- |
| Korean adult first responses, 대학생 152 (Park 2008) | 58.3% [33–77] n=36, 2 ties | 69.4% [44–87] n=36, 4 ties | 70.8% [48–87] n=36, 5 ties | 66.7% [59–77] n=168, 12 ties |
| Korean child first responses, 초등 4–6학년 175 (Park 2008) | 70.4% [50–88] n=27, 2 ties | 81.5% [60–96] n=27, 2 ties | 81.5% [60–96] n=27, 2 ties | 85.5% [79–93] n=166, 6 ties |
| Korean child first responses, 초등 2·4·6학년 340 (1992) | 60.2% [48–73] n=54, 11 ties | 68.5% [58–80] n=54, 8 ties | 70.4% [60–81] n=54, 8 ties | 67.5% [58–77] n=103, 11 ties |
| Korean prompted ratings, 1–10 (2019), 2–4 words | 50.0% n=53, 5 ties | 66.0% [61–75] n=53, 2 ties | 63.2% [61–68] n=53, 3 ties | 69.2% [63–79] n=99, 5 ties |
| translated reciprocal pairs (USF in Korean) | 33.3% [9–61] n=12, 4 ties | 70.8% [55–88] n=12, 5 ties | 66.7% [50–83] n=12, 6 ties | 70.7% [58–82] n=29, 9 ties |
| ordering reversals of the 80 written pairs (target 0) | 5 of 64 scoreable, 3 ties | 0 of 64, 3 ties | 0 of 64, 2 ties | 0 of 67, 2 ties |
| Korean WS-353 Spearman (translation not committed) | 0.619 on 57 pairs | 0.639 on 57 | 0.643 on 57 | 0.737 on 135 |
| broadcast hold-out: high clues reaching 95 / early triggers on ordinary clues | 1 of 4 / 0 of 2 | 1 of 4 / 0 of 2 | 1 of 4 / 0 of 2 | 1 of 5 / 0 of 5 |
| broadcast hold-out MAE, all / ordinary clues, in points | 6.75 / 8.00 (6 clues) | 9.33 / 18.25 | 8.75 / 14.00 | 10.24 / 13.58 (10 clues) |

Only 6 of the 20 hold-out clues have an answer among the first 500 columns and 10 of 20 among the 2,012; no hold-out clue has a low (below 60%) reading on a readable answer, so the low-score error cannot be reported from the shipped columns. The research run that computes any pair outside the answer columns (frozen channels, 18 scoreable hold-out clues) gave the full figures for the selected table against the baseline:

| research path, all pairs (pair features, not table cells) | baseline | selected |
| --- | --- | --- |
| broadcast hold-out, 18 clues: MAE; high clues reached; early triggers | 11.94; 2 of 8; 0 | 9.72; 2 of 8; 0 |
| Park adult first responses, 482 comparisons, 16 cues, 21 ties | – | 67.7% (+1.1 points [−1.2, +4.0] against the baseline) |
| Park child first responses, 477 comparisons, 17 cues, 12 ties | – | 75.7% (+4.8 points [+2.7, +6.8]) |
| USF test pairs, 80 reciprocal pairs | 46.9% (21 ties) | 68.1% (17 ties; +21.3 [+10.2, +32.1]) |
| Korean school 1992 reciprocal pairs, 25 | 54.0% (7 ties) | 54.0% (3 ties; ±0 [−22.4, +25.0]) |
| SWOW English reciprocal pairs, 245 | 49.4% (60 ties) | 67.1% (47 ties) |
| Korean prompted ratings, 407 comparisons, 15 clusters | 65.0% | 69.8% (+4.8 [+1.9, +7.8]) |

Source: `measurements/difficulty/evaluation.json` and `human-display.json` of the research branch; the research path has no ordinary and low error split for the selected table.

Cases that got worse (not tuned):
- The three comparisons the selected table orders against the 1992 children, which the baseline had right: 악기 → 바이올린 over 피아노, 악기 → 소리 over 탬버린, and 채소 → 당근 over 배추. The directional-only table gets the same three wrong. Nothing else among the 182 shared first-response, rating and reciprocal comparisons got worse; 41 got better.
- The broadcast MAE on the 6 clues both 500-answer tables can read rises from 6.75 to 8.75 (ordinary clues 8.00 to 14.00): 영화관 → 데이트 92.5 (baseline 77.5, selected 73.0) and 영화관 → 티켓 96.5 (83.0, 84.0) stay low, 서점 → 수필 80.0 reads 81.0 on the baseline and 71.5 on the selected table. The 95% hit on 도로 → 자동차 and 도로 → 버스 stays missed (92.5, 92.0). The 18-clue research figure improves, so the readable subset and the full set disagree; the subset is small.
- Early triggers on the broadcast hold-out stay at 0, but high clues reached stay at 1 of 4: the selected table does not read broadcast 95% clues at 95%, it raises the 95-point counts elsewhere (below).
- 프랑스 → 파리 reads 95.0 and 파리 → 프랑스 96.0; 도장 → 유도 (hold-out 95.5) reads 85.5.

### 95% counts, lost and gained clues, fallback and hints per stage

Words other than the answer that score 95% or more, per answer column (`variety`):

| table | answers | per answer: min, 25%, median, 75%, 90%, max | mean | answers with none (hints run to the automatic closest word) |
| --- | ---: | --- | ---: | ---: |
| baseline | 500 | 0, 1, 2, 4, 9, 56 | 3.7 | 59 |
| directional | 500 | 0, 4, 9, 19, 34, 129 | 14.8 | 24 |
| selected500 | 500 | 0, 1.75, 4, 9, 15, 74 | 6.8 | 63 |
| selected (expanded bank) | 2,012 | 0, 1, 3, 6, 13, 92 | 5.2 | 469 (406 of the 1,512 added, 63 of the 500 prior) |

Against the baseline on the 500 shared answers, the selected table gains 1,836 hint-and-answer cells at 95% in 364 answers and loses 304 cells in 214 answers; the directional-only table gains 5,618 in 455 answers and loses 81 in 72. Of the 1,524 reviewed clue rows (`reviewed-clues.tsv`, 12 of them for original answers), the selected table reads at least one decisive clue at 95% for 315 answers; the baseline holds only the 12 original rows and none reaches 95%.

Hints a computer presenter gives in one stage until a hint of 95% ends it (transition) or the tenth hint shows the closest word (fallback), from `calibration/word-hints.ts`: 400 all-computer four-seat matches per cell at step 3, seeds 1 and 5000 (the same seeds for every table), mean hints per stage with a 95% bootstrap interval over matches. hard and expert use the same hint parameters, so they read the same.

Seed 1:

| level | baseline (original bank) | directional-only (original bank) | selected (original bank) | selected (expanded bank) |
| beginner | 5.69 [5.58–5.80], 95% 69%, fallback 31% | 4.04 [3.96–4.12], 95% 89%, fallback 11% | 5.16 [5.06–5.27], 95% 75%, fallback 25% | 6.04 [5.92–6.17], 95% 64%, fallback 36% |
| easy | 4.87 [4.75–5.00], 95% 71%, fallback 29% | 3.12 [3.03–3.20], 95% 90%, fallback 10% | 4.37 [4.25–4.49], 95% 77%, fallback 23% | 5.38 [5.24–5.52], 95% 65%, fallback 35% |
| normal | 3.10 [3.00–3.21], 95% 88%, fallback 12% | 2.50 [2.43–2.57], 95% 94%, fallback 6% | 3.25 [3.15–3.36], 95% 86%, fallback 14% | 4.10 [3.97–4.24], 95% 77%, fallback 23% |
| hard | 2.52 [2.41–2.63], 95% 85%, fallback 15% | 1.52 [1.45–1.59], 95% 95%, fallback 5% | 2.43 [2.33–2.53], 95% 86%, fallback 14% | 3.44 [3.31–3.58], 95% 76%, fallback 24% |
| expert | 2.52 [2.41–2.63], 95% 85%, fallback 15% | 1.52 [1.45–1.59], 95% 95%, fallback 5% | 2.43 [2.33–2.53], 95% 86%, fallback 14% | 3.44 [3.31–3.58], 95% 76%, fallback 24% |

Seed 5000:

| level | baseline (original bank) | directional-only (original bank) | selected (original bank) | selected (expanded bank) |
| beginner | 5.67 [5.56–5.78], 95% 70%, fallback 30% | 3.95 [3.87–4.03], 95% 90%, fallback 10% | 5.10 [4.99–5.21], 95% 76%, fallback 24% | 6.12 [6.00–6.25], 95% 63%, fallback 37% |
| easy | 4.91 [4.79–5.03], 95% 71%, fallback 29% | 3.09 [3.01–3.18], 95% 90%, fallback 10% | 4.25 [4.12–4.39], 95% 78%, fallback 22% | 5.40 [5.26–5.54], 95% 65%, fallback 35% |
| normal | 3.06 [2.96–3.16], 95% 88%, fallback 12% | 2.43 [2.36–2.49], 95% 95%, fallback 5% | 3.11 [3.01–3.22], 95% 88%, fallback 12% | 4.10 [3.97–4.23], 95% 77%, fallback 23% |
| hard | 2.61 [2.50–2.71], 95% 84%, fallback 16% | 1.53 [1.47–1.60], 95% 95%, fallback 5% | 2.35 [2.24–2.46], 95% 87%, fallback 13% | 3.42 [3.29–3.56], 95% 76%, fallback 24% |
| expert | 2.61 [2.50–2.71], 95% 84%, fallback 16% | 1.53 [1.47–1.60], 95% 95%, fallback 5% | 2.35 [2.24–2.46], 95% 87%, fallback 13% | 3.42 [3.29–3.56], 95% 76%, fallback 24% |

Normal presenters: on the original bank the selected table gives 3.25 [3.15–3.36] and 3.11 [3.01–3.22] hints per stage on the two seeds against 3.10 and 3.06 for the baseline, so the figure does not fall as the research check (3.08 to 2.95) reported; the intervals overlap and the research check used another loop. On the expanded bank normal presenters take 4.10 [3.97–4.24] hints and reach the fallback in 23% of stages, against 12% on the baseline, because 469 of the 2,012 answers have no word at 95%. That rise is the unresolved quality miss of this edition: nothing was tuned or special-cased for it, and the 406 added answers are listed in `editions/expanded-2012-v1-no95.tsv`.

### Bot levels (GAMES-20 harness)

`WORD_EDITION=<id> node packages/engine/calibration/simulate.ts word-compass --matches 400 --seed <s>` plays the existing reference players against one computer at each level, four seats, step 3. Seed 1 is the first look and seed 1000 the independent verification; the rate is the average relative rank, tied places shared, target 50%.

| level | original table, seed 1 | original table, seed 1000 | expanded edition, seed 1 | expanded edition, seed 1000 |
| --- | --- | --- | --- | --- |
| beginner | 0.0% [0.0–0.1] | 0.1% [0.0–0.3] | 0.0% [0.0–0.0] | 0.0% [0.0–0.1] |
| easy | 0.5% [0.1–0.9] | 0.3% [0.0–0.6] | 0.1% [0.0–0.2] | 0.4% [0.1–0.7] |
| normal | 49.0% [45.6–52.4] | 52.0% [48.8–55.3] | 54.0% [50.7–57.3] | 50.2% [46.9–53.6] |
| hard | 87.5% [86.0–88.9] | 88.5% [87.1–89.8] | 88.9% [87.6–90.2] | 87.8% [86.5–89.2] |
| expert | 87.5% [86.0–88.9] | 88.5% [87.1–89.8] | 88.9% [87.6–90.2] | 87.8% [86.5–89.2] |

400 matches per level and seed, 95% Wilson interval. `normal` is inside 45–55% in all four runs (49.0, 52.0, 54.0 and 50.2), and the independent seed puts the expanded edition at 50.2% [46.9–53.6], so no bot parameter was touched. `beginner` and `easy` win almost no matches against the reference player on either table, as before; `hard` and `expert` are the same level for Hidden Word (88.9% and 87.8% against 87.5% and 88.5% on the original table), so the order of adjacent levels holds with equality at the top, as it did on the original table. The reference player is the harness's scripted one, which guesses over every possible hidden word of the edition's own table; against the expanded edition it chooses among 2,012 words instead of 500. No human match data exists, so these are simulated estimates only. The run on seed 1 was the first look and nothing was tuned between the seeds.


### Rollout

From T272 until T346 new games were dealt from `expanded-2012-v1`; T346 replaced it with `expanded-2012-v2` and removed v1, T433 replaced that with `expanded-2012-v2-tenths` and removed v2, and T444 replaced that with `expanded-2112-v2-tenths` (see [Selected release](#selected-release-expanded-2112-v2-tenths-t444)). The versions and counts below are those of T272. New games are dealt from the current edition and from the room's last five deals' exclusion: `main.ts` passes `wordEdition: CURRENT_WORD_EDITION` and `excludeWordDeals`, the server does not start when that edition is not in `word-data`, and a game saved without an edition field still plays the original table. The word-compass engine version is 5 and the golden fixture holds the four earlier shapes on the original table (byte-equal to the version-4 records) followed by the same four on the current edition, with seat 0 giving a real 95% hint and a real guess. `src/modes/word-release.test.ts` plays two seats through the room's messages on the committed shards: six starts in one room and in a second room share no word within a room (180 words each, the seventh start avoids deals two to six), a new game reaches the guess stage on a 95% hint, one runs to the automatic closest word, a game restored after its prep plays on to the same scores as the uninterrupted one, and a version-4 snapshot restored under the new default keeps the original table while the room's next game uses the new edition.

### Extra hint ranks against the enlarged bank (T273, measured 261210)

`evaluate_new_hints.py` recomputes the pilot's rank-only fusion for the 20,000 hints outside the vocabulary (KURE title and lead similarity, masked-word probability, lead mentions) against all 2,012 answers, then reads a rank-to-percent map fitted on the 1,239 vocabulary probes the game scores for real, and reports the 에펠탑 → 파리 rank (1 of 500 in the pilot), percent and 95-transition errors, upper-term and synonym ranks and false positives. The `ranks` step needs torch, transformers and the pilot's local KURE and KLUE checkpoints on a GPU; the `report` step needs NumPy and SciPy only. Measured 261210 on `expanded-2012-v2` (2,012 answers; `ranks` 91 s on the RTX 2080 Ti, 21,239 hints = 20,000 + 1,239 probes): 에펠탑 → 파리 is rank 1 of 2,012 (1 of 500 in the pilot). On the 1,239 probes the game's best answer is the retrieval's top 1 for 27.0% and top 5 for 50.2% (MRR 0.38). The rank-to-percent map (cross-fitted) mean error is 17.0 points over 2.49 M cells, 57.4 at 80-95% and 68.7 at the 2,568 game-95%+ cells; it predicts no transition at all, so all 2,568 are missed and none premature. Relations (small, sparse labels): synonyms 15 with top-5 13% and median rank 470, upper terms 40 with top-5 37.5% and median rank 13.5, one lower term. 47 of 56 relation cues have an unlabelled rank-1, an upper bound on false positives. Decision: not score-ready. The 20,000 stay rank-only, outside the answer pool and without a percent; any release of extra playable hints needs its own measured change.

## The re-spaced scale above 94%: `expanded-2012-v2` (T346)

`expanded-2012-v1` put most near-synonyms at 94%: in `display_boundaries` the steps from 85% to 94% are about 0.008 of similarity apart, but the 94.0→94.5 and 94.5→95.0 steps were 0.040 and 0.038 apart, so the similarities 0.456–0.534 all showed 94.0–94.5%. The owner asked on 261210 to raise those through the scale's coefficients, not by adding a point (`고추장 ← 고추` at 94% was the example). The eight boundaries above 94% now continue the last spacing below 94% (0.0081) and widen by one ratio, 1.3188, so that the 98% boundary stays at the same similarity, 0.7281; the 95% boundary moves from 0.5340 to 0.4809. Signal weights, the curve, the 25% broadcast mix and every boundary below 94% are unchanged.

The edition is built without `--study-scores`: every answer, the original 500 included, is scored through the one directional path. `--similarity-out` keeps the hints × answers similarity before encoding (float32, 1.3 GB), so a later change of the display scale can be measured without the 70-minute scoring.

```sh
python3 apps/server/word-data/build.py <build inputs above> --directional <prepared dir> --cloze-cache <assembled cache with cloze-cache.manifest.json> --out <work>/scores --similarity-out <work>/similarity.npy
python3 apps/server/word-data/score_shards.py shard --data <work>/scores --out apps/server/word-data/editions/expanded-2012-v2 --edition expanded-2012-v2
python3 apps/server/word-data/calibration.py cells --scores <work>/scores/scores.bin --lookup <work>/scores/association.json.gz
```

Measured 261210 against the raw v1 table of the T289 release build (same vocabulary and answer order):

- Below 93.5% nothing moved: the recomputed original 500 equal the pinned study table in all 82,510,559 cells, and the added 1,512 differ in 37 of 249,519,200 cells by half a point (float rounding at a boundary). Exact cells are the same, and the ten closest words of every answer are the same.
- Non-exact cells at 95% or more: 10,448 → 16,318; at 96% or more: 3,190 → 6,738. Of the 14,237 v1 cells at 93.5–94.5%, 5,870 reach 95%. The counts at 90%, 93% and 94% or more are unchanged.
- Answers with at least five other words at 95% (the GAMES-22 deal): 691 → 972 (original 500: 226 → 311; added: 465 → 661). Answers with no 95% word: 469 → 315.
- Broadcast clues (non-exact): mean absolute error 11.80 → 11.72 on the 28 fitting pairs and 10.24 → 10.19 on the 10 held-out pairs; the largest moves are toward the broadcast (`서점 ← 책` 95.0 → 96.0 against 97.5, `손님 ← 고객` 94.5 → 95.0 against 99.8).
- Examples (secret ← entered hint): `고추 ← 고추장` 94.5 → 95.0, `컴퓨터 ← 키보드` 94.5 → 95.0, `바다 ← 파도` 95.5 → 96.5, `김치 ← 배추` 96.5 → 97.0; `고추장 ← 고추` stays 94.0 (its similarity is just above the 94% boundary, below the new 94.5 one).
- The pinned observation `빵 → 우유` in calibration.py reads 95.5 (95.0 on v1); `calibration.py cells` and the library's checks pass.
- Bot pace (`word-hints.ts --matches 400 --seed 5000 --levels beginner,normal,expert --seats 4 --dir <table>`, the same seeds on both tables; the deals differ because each table deals its own dealable answers): `normal` 1.992 [1.989–1.994] → 1.992 [1.989–1.995] hints per stage with every stage ending in a transition; `beginner` 3.155 → 3.164, fallback 0.09% → 0.22%; `expert` 1.00 on both. Computer presenters pick from their ranked hint lists, so the higher scale hardly changes their pace.
- Bot level (`WORD_EDITION=expanded-2012-v2 simulate.ts word-compass --matches 400 --seed 1 --levels normal`): `normal` 50.2% [46.9–53.6], inside the 45–55% tolerance (v1 on the same seed after T345: 51.9% [48.7–55.2]). No bot parameter was touched.

`expanded-2012-v1` is removed from the tree with T346; a stored game of it closes as a failed room (ARCH-8). The engine version is 6, and the golden fixture keeps its four original-table records byte-equal and re-records the four current-edition ones on v2.


## Candidate edition from a frozen offline profile (T428)

`build.py --candidate-profile FILE --work DIR` builds `expanded-2012-v3` in a work folder of its own. It never touches the edition that games use: a work folder inside this folder, or inside any folder that holds a released table (`scores.bin` or `scores.manifest.json`), is refused. All 2,012 answers, the original 500 included, take the one directional path, so the study table, `--out`, `--similarity-out` and `--cloze-model` are refused too. The profile must pin the same graphs and masked-word table as the shipped `profile.json`. A profile that weighs `in-direct` or `in-role` is given the dictionary lexicon; the default path is unchanged.

```sh
python3 apps/server/word-data/build.py cc.ko.300.vec.gz \
  NNG.csv Foreign.csv NNP.csv Group.csv Place.csv Wikipedia.csv Person.csv \
  --dictionary krdict.zip --corpus wiki/train-0.parquet wiki/train-1.parquet wiki/train-2.parquet \
  --gloss-model e5.onnx --gloss-tokenizer tokenizer.json \
  --directional <prepared dir> --cloze-cache <assembled cache> \
  --candidate-profile word-similarity/association-profile.json --work <work folder>
python3 apps/server/word-data/test_association_build.py   # invented words, no download, a few seconds
```

`--slice 양궁 고무` scores only those answers, with the whole bank still behind the presenter hints, so each column equals the full build's. A slice writes `slice/` and can never become an edition.

### Resume

Run the same command again. Finished batches (`--batch-answers`, 50 by default) are checked and kept, and the rest are scored; each run reads the sources again before it scores. `--max-batches N` stops after N new batches. Once every batch is there, a run only assembles and compares, without reading the sources.

The key of a build covers every input file below, the code of `build.py`, `bot_clues.py`, `association_build.py` and the library, the package versions, the vocabulary order, the answer order and the batch size. Any change gives another key and another folder, so nothing is reused. A batch from another key or a damaged one stops the run, and so does a missing batch at assembly or a cloze cache whose manifest does not name all 13 partitions.

### Output

```text
<work>/<key>/identity.json                      every input digest and setting behind the key
<work>/<key>/batches/batch-NNNN.npz             checkpoints
<work>/<key>/scores/                            scores.bin and association.json.gz (words; nearest and botHints per answer)
<work>/<key>/editions/expanded-2012-v3/         shards and scores.manifest.json, written by score_shards.py
<work>/<key>/output.manifest.json               written last: key, size, SHA-256 of scores, table and edition manifest, shards
```

A folder without `output.manifest.json` is not finished. `score_shards.py verify <work>/<key>/editions/expanded-2012-v3` checks the edition on its own. Raw evidence, the work folder and model files stay out of Git.

### Inputs by version and digest

The sources are those of the library's README ([real data](../../../word-similarity/README.md)). SHA-256 as recorded on 2026-12-16:

| input | version | SHA-256 |
|---|---|---|
| `cc.ko.300.vec.gz` | fastText Korean CC and Wikipedia vectors | `9d71f0ae144e0f89dd233bfa7eca421be26bd1e5dd18e2cc56888a04be982d97` |
| noun files, in the order above | MeCab-Ko-Dic `seed` at `df15a487` | `f3b6be8d…`, `6634260d…`, `48bbb165…`, `3ad1e76d…`, `3f205556…`, `c46f81b6…`, `df12ef91…` |
| `krdict.zip` | Korean Basic Dictionary JSON, 2026-11-19 | `347fe2d225ff2adb48e4ca04fc7ad2004ff4b051b16925b3f43f4d8ce9584adc` |
| three Wikipedia files | `20231101.ko` | `28ff69a4…81bb03`, `60795ca3…8dd14`, `5e16f59e…e2be64` |
| `e5.onnx`, `tokenizer.json` | multilingual E5 small, quantized, `614241f6` | `dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88`, `0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39` |
| prepared dir | commit `60f0f56f`, `research/hidden-word/data` | pinned file by file in `source-versions.json` (`b2d93d4a…3fe1a`); graphs in the profile |
| assembled cache | T289, `klue/roberta-base@02f94ba5` | its `cloze-cache.manifest.json` is `0c88ab7b12e818861b7220886be75ab1d5f4ae6aa1d93886575914f93bb6d350` and lists its own files |
| reference vocabulary | `association.json.gz` of this folder | `994348ed98dddcf87864e7c562ee0f2d9e6f87a959affaf9f47d68ab3467860b` |
| answers | `answers.txt`, 2,012 | `d393f71449c5176354907be1f7012bdf5eeeafb75099def47f35b149166329ab` |
| profile | `association-profile.json` (T427) | `4a858cec478f056f17981f5ccc43ef90af9930374cc8ec27c5692e3462bda7dc` |

The run used Python 3.10 with NumPy 1.26.4, SciPy 1.15.3, onnxruntime 1.23.2, tokenizers 0.23.3 and pyarrow 25.0.1. The assembled cache was only in a temporary folder of the build machine. If it is gone, make it again with `build.py cloze` and `cloze-assemble` above (about 8 GPU hours); the prepared dir cannot be made from this repository.

### Real slice (2026-12-16)

`--slice 양궁 고무 --batch-answers 1` with `association-profile.json` over the inputs above: 12 min 20 s wall clock and 4.1 GB peak memory, almost all of it reading the sources; key `0d03e153963d14bc`, 165,038 × 2, `scores` `8057cba5…7a`, `table` `a370c4cf…4e`. A second run of the finished folder took 16 s. A copy with its second batch and output manifest removed scored that batch again in 11 min 54 s and gave byte-identical scores, table and output manifest. Each column has one 100%.

| answer | entered hint and percentage | other words at 95% or more |
|---|---|---:|
| 양궁 | 활 94.0, 화살 86.5, 농구 95.0, 탁구 95.0, 석궁 88.0, 주몽 69.5, 국궁 96.5 | 6 |
| 고무 | 천연고무 92.5, 플라스틱 93.0, 라텍스 91.0, 탄력 90.5, 생고무 95.0, 고무나무 97.0, 탄성 87.5, 타이어 87.5 | 2 |

The fifteen percentages equal those of the T427 trial. With this profile 고무 has fewer than the five words at 95% that a game needs to deal it. This is a build check and no verdict on the candidate, which T429 builds in full and compares.

## Tenths of a point: `expanded-2012-v2-tenths` (T432)

**The earlier edition.** It left the tree with T444; [Selected release](#selected-release-expanded-2112-v2-tenths-t444) has the command that brings it back. Its sections describe it as it was.

This edition holds every pair of `expanded-2012-v2` in steps of 0.1 (manifest version 2). The sources, weights, evidence and curve are unchanged, so it is checked against v2 cell by cell and is not a candidate under GAMES-31.

**Scale.** Each half-point step covers a range `[lo, hi)` of the association before rounding. `fine_scale.py` cuts that range into five equal parts: `tenths = 5 × v2 cell + clip(floor(5 × (s − lo) / (hi − lo)), 0, 4)`. The half-point part is v2's own cell, so rounding down to the half point always gives the v2 score and the same hints start guessing. The edges come from bisecting `word_similarity.scorer.encode` with the shipped profile, in float32, and are kept in the edition's `scale.json`. The curve gives 197 steps, 0.0 to 98.0. The highest, 98.0, has no upper edge in the profile and ends at the largest association of the matrix, 0.8253598, so the highest non-exact score is 98.4.

**Make it again.** `similarity.npy` is the unrounded matrix (float32, 1,328,225,952 bytes) that `build.py` writes beside the table with `--similarity-out`; scoring it takes about 70 minutes. Use a Python with the packages of `word-similarity/requirements.txt`. `build` and `check` took about 3.5 and 3 minutes and hold the matrices in memory, about 2.7 GB.

```sh
python3 apps/server/word-data/build.py <build inputs and cloze cache as above> --directional <prepared dir> --out <work>/scores --similarity-out <work>/similarity.npy
python3 apps/server/word-data/fine_scale.py build --similarity <work>/similarity.npy --table <work>/scores/association.json.gz \
  --base apps/server/word-data/editions/expanded-2012-v2 --out <work>/tenths
python3 apps/server/word-data/score_shards.py shard --data <work>/tenths --out apps/server/word-data/editions/expanded-2012-v2-tenths --edition expanded-2012-v2-tenths --cell u16
cp <work>/tenths/scale.json apps/server/word-data/editions/expanded-2012-v2-tenths/
python3 apps/server/word-data/fine_scale.py check --similarity <work>/similarity.npy --base apps/server/word-data/editions/expanded-2012-v2 --edition apps/server/word-data/editions/expanded-2012-v2-tenths
python3 apps/server/word-data/fine_scale.py counts --edition apps/server/word-data/editions/expanded-2012-v2-tenths --words 고무,안방,모내기,양궁
python3 apps/server/word-data/test_fine_scale.py
python3 apps/server/word-data/presenter_hints.py apply apps/server/word-data/editions/expanded-2012-v2-tenths   # last: see Everyday words
```

| input | SHA-256 |
| --- | --- |
| `similarity.npy` (T346 build) | `efe14296e1e1967b54bc71146e8e3e68b8f2b4a7ccd3d1535d92c908cca7d4db` |
| `word-similarity/profile.json` | `de38a0d6c284ca7b01cc9375619d392f84d73cfab8b3e981af915ff209684ca6` |
| v2 `scores.manifest.json` | `675a4cc12bc7e3fbd586fd428f033a433565061107e4df1caecbd588a3eeed32` |
| v2 and tenths `association.json.gz` (the same file until `presenter_hints.py`) | `b04c2c82f678fbb112f36b2a7db0b2deffc3feb4e3989cdd2f1e42ee82dae760` |
| tenths `scores.manifest.json` (result, before `presenter_hints.py`) | `eb0968ca231c35108f9b6ef548e505898428ec666b267532f00eaf5bf0a4b66c` |

**Is the matrix v2's own association?** `build` refuses it unless the vocabulary and answer order match v2's manifest and at most 1 cell in 100,000 differs from v2 when encoded again, each by one half-point step. Measured 261216 over all 332,056,456 cells: 66 differ, each by 0.5, and none crosses 95.0. They are float32 rounding at a step edge; the same 66 cells lie just outside their v2 step and take its nearest part. `scale.json` lists them.

**Checks on the finished edition (261216).** Over the whole matrix, 0 cells round down to anything but their v2 cell, 0 differ from a rebuild, and only each answer's own cell is 100.0. In all 2,012 columns the tenths never fall as the association rises, the 66 edge cells left out. The closest hints are sorted by tenths and then by association; that order is v2's, so the word table was byte for byte the same file, `botHints` included. T434 then reordered `botHints` ([Everyday words](#everyday-words-for-computer-presenters-t434)), so `fine_scale.py check` now passes only on the table from before: `git show ba896972:apps/server/word-data/editions/expanded-2012-v2-tenths/association.json.gz`, with its manifest.

Cells per tenth around 95.0:

| 94.5 | 94.6 | 94.7 | 94.8 | 94.9 | 95.0 | 95.1 | 95.2 | 95.3 | 95.4 | 95.5 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 659 | 614 | 633 | 598 | 579 | 1,546 | 1,392 | 1,259 | 1,139 | 1,093 | 735 |

Hints above 95.0 per answer, words that contain the answer included: least 0, median 4, mean 7.34, most 118; 345 answers have none.

**Answers that can be dealt (GAMES-22).** 435 of the 2,012 answers have at least ten hints above 95.0 that do not contain them.

| answer | hints that count | words |
| --- | ---: | --- |
| 고무 | 2 | 플라스틱 탄력 |
| 양궁 | 5 | 경기 농구 펜싱 탁구 국궁 |
| 모내기 | 7 | 벼 벼농사 못자리 볍씨 이앙기 김매기 논매기 |
| 안방 | 13 | 방 사랑방 부엌 마루 안채 작은방 큰방 건넌방 골방 대청마루 뒷방 웃방 윗방 |

**Size.** The scores are 664,112,912 bytes in ten shards of at most 67,108,248 bytes, and the whole folder is 668,456,036 bytes tracked. The staged size is under [Earlier release](#earlier-release-expanded-2012-v2-tenths-t433).

## Selected release: `expanded-2112-v2-tenths` (T444)

New games use **`expanded-2112-v2-tenths`** with word-compass engine version 9. The practice, submitted hints, the automatic clue, computer seats and the shown percentage all read its 0.1 scores. A hint at 95.0 or more starts the guessing. Games on the original 500-answer table keep their half-point scores and their whole bank. All figures were measured on 261216.

**Answers.** The edition has 2,112 answers, and **540 of them are dealt**: the 435 that the earlier edition dealt, the 100 new ones, and 5 earlier answers that reach ten qualifying hints through one added word each. Those five are 우동, 에스프레소, 프린터, 동메달 and 운동장. `word-compass.test.ts` checks the engine's list against every cell, against the list recorded at the build and against the earlier 435, and draws 180 different words in six deals in a row for 200 seeds. A start with fewer than 30 unused words left is refused. The 100 new answers are:

> 음식 동물 돈 물 책 고기 건물 옷 머리 마음 과일 양념 식물 꽃 채소 집 어머니 그림 혈액 곤충 노래 시간 아버지 경기 투수 빵 몸 세균 밥 전기 유럽 얼굴 엔진 현악기 홈런 타악기 튀김 금속 대학 술 올림픽 주식 그릇 비행기 선거 공연 가족 식사 아침 선박 운동 사랑 콩 태양계 춤 일요일 찌개 반찬 동생 감정 아시아 문제 수업 길 가게 경찰 서울 바닷물 음료 전화 우승 곡물 결혼 가축 단맛 부부 한글 부모 선수 방 공휴일 승용차 초등학교 글씨 불 골키퍼 음력 우편 미술 화면 공룡 반죽 치아 농촌 반주 대중교통 향신료 항공사 쓰레기 슛

**Hint words.** 68,234 dictionary headwords were added to the 165,038 earlier words, 233,272 in all; none was cut for size. 9,113 of them are everyday and 39,127 can also be typed with the dictionary's spaces, as can 2,951 earlier words. [The list and its rules](#dictionary-headwords-for-new-hints-t437) come from 978,793 distinct game forms. 91,800 of those were already supported, and these were left out:

| reason | game forms |
|---|---:|
| no word vector | 574,652 |
| other part of speech | 119,913 |
| only dialect, North Korean or archaic senses | 107,741 |
| proverb or idiom | 14,277 |
| not Hangul or over 15 syllables | 2,176 |

**Example scores.** 버스기사 gives 87.8 for 버스 and 84.1 for 택시, also when typed as `버스 기사`. It contains 버스, so it does not count toward dealing 버스 and no computer gives it. `word-release.test.ts` checks that the practice, the submitted hint and a computer seat read the same 87.8. [More examples](#added-hint-words):

| hint | closest answer |
|---|---|
| 너 | 사랑 87.1 |
| 그녀 | 사랑 88.8 |
| 누구 | 사랑 84.0 |
| 무엇 | 마음 84.9 |
| 이것 | 문제 83.4 |
| 버스터미널 | 터미널 95.2 |
| 버스정류장 | 정류장 94.0 |
| 택시기사 | 택시 92.8 |

**Cell comparisons.** All 332,056,456 earlier pairs keep their score: **0 differ**. Scored again through the extended path, 4 of them came out 0.1 away and none crossed 95.0; the edition keeps the earlier value. Added evidence changed nothing for the earlier words: 0 of 8,747,014 cells over 53 answers differ. The 100 new answers match the reviewed evidence with 0 mismatches. [All checks](#checks-measured-261216)

**Play.** [The play record](editions/expanded-2112-v2-tenths-play.md) (T443) ends with the verdict **`switch`**. These are simulated estimates; no human comparison was made.

| | this edition | earlier edition |
|---|---|---|
| `normal`, seed 1 | 48.5% [45.3–51.7] | 49.7% |
| `normal`, seed 20261216 | 51.2% [48.0–54.4] | 48.4% |
| hints per stage | 1.995 | 1.995 |
| fewest everyday presenter words above 95.0 for a dealt answer | 3 | 3 |

Some added words start the guessing for an answer they do not bring to mind, such as 좌동 for 우동. The record lists them.

**Size.** The tracked edition folder is 992,396,608 bytes. `pnpm --filter ./apps/server stage:data` puts 1,076,743,390 bytes into `dist/word-data`, under the limit of 1,200,000,000 and 324,057,515 more than the 752,685,875 of the earlier release. The free disk of the VPS has not been checked, so look at it before the rollout.

**The earlier edition is removed.** A stored game of `expanded-2012-v2-tenths` is never rescored: its room closes as a failed room at the first timed step that needs a score (ARCH-8). These research tools still read that edition: `fine_scale.py check`, `extend_edition.py build` and `check`, `screen_answers.py`, and `added_cues.py make` and `headwords.py build` for its word table. To run them, bring it back and do not commit it:

```sh
git restore --source=0d787df3 --worktree -- apps/server/word-data/editions/expanded-2012-v2-tenths
```

`fine_scale.py check` and `association_check.py` also need v2, whose command is in the next section. Without the earlier edition `test_screen_answers.py` skips its one test on the recorded evidence.

## Earlier release: `expanded-2012-v2-tenths` (T433)

T444 replaced this release. From T433 until then new games used **`expanded-2012-v2-tenths`** with word-compass engine version 8. The practice, submitted hints, the automatic clue, computer seats and the shown percentage all read its 0.1 scores. A hint at 95.0 or more starts the guessing. Games on the original 500-answer table keep their half-point scores and their whole bank.

**Play on this edition.** [The play record](editions/expanded-2012-v2-tenths-play.md) (T435) has the hint counts of every dealable answer, the pace and level of computer players, a guessability stand-in and what a stricter deal rule would cost.

**Deal rule (GAMES-22), unchanged since.** A new game deals only answers that at least ten hints score above 95.0 for. The answer itself, a word that contains it and a hint at exactly 95.0 do not count. **435 of the 2,012 answers** qualify; under v2 it was 972, with five words at 95% or more. 고무, 양궁 and 모내기 are not dealt, then or now. Six deals in a row need 180 different words, so a room always has enough; a start with fewer than 30 unused words left is refused.

**v2 is removed.** A stored game of it is never rescored: its room closes as a failed room at the first timed step that needs a score (ARCH-8). The research tools above (`association_check.py`, `association_report.py`, `fine_scale.py`) still compare against v2. To run them, bring it back and do not commit it:

```sh
git restore --source=e984686a --worktree -- apps/server/word-data/editions/expanded-2012-v2
```

Without it `test_association_check.py` skips its one test on the public edition.

**Size.** `pnpm stage:data` puts 752,685,875 bytes into `dist/word-data` (measured 261216). Before, with v2 alone, it was 420,610,408, so the api image grows by 332,075,467 bytes, about 332 MB.

## Everyday words for computer presenters (T434)

A computer presenter and the automatic clue never give a word that contains the answer, and they put an everyday word that starts guessing before a rarer one with a higher score (GAMES-30). A person may still enter any supported word, 고무나무 for 고무 included.

`presenter_hints.py` orders the presenter shortlists (`botHints`) of an edition from its own table and scores: everyday words from 95.0, then rarer words from 95.0, then the words below 95.0, each part in the order `bot_clues.py` gave it. Words containing the answer are taken out and none is added. The scores, `nearest` and the deal rule do not change. It rewrites the manifest's `table` digest too.

```sh
python3 apps/server/word-data/presenter_hints.py apply apps/server/word-data/editions/expanded-2112-v2-tenths    # standard library only, about 7 seconds
python3 apps/server/word-data/presenter_hints.py check apps/server/word-data/editions/expanded-2112-v2-tenths
python3 apps/server/word-data/presenter_hints.py report apps/server/word-data/editions/expanded-2112-v2-tenths --words 안방,모내기,바다,김치
python3 apps/server/word-data/test_presenter_hints.py
```

**What counts as everyday.** The vocabulary is in the frequency order of the source word vectors. A word is everyday when its place is under `EVERYDAY_RANK`, or when it is one of the answers of the edition. The examples need a value above 28,932 (벼농사) and at most 52,099 (건넌방). Values tried on the 435 dealable answers of the earlier edition, counting shortlist words above 95.0 that do not contain the answer (measured 261216):

| `EVERYDAY_RANK` | answers with none | fewer than three | fewer than six |
| ---: | ---: | --- | ---: |
| 15,000 | 0 | 2: 깍두기, 별자리 | 37 |
| 20,000 | 0 | 2: 깍두기, 별자리 | 20 |
| 30,000 | 0 | 2: 깍두기 (김치 동치미), 별자리 (점성술 항성) | 13 |
| 35,000 | 0 | 2: 깍두기, 별자리 | 7 |
| 38,000 | 0 | 1: 별자리 | 4 |
| **40,000** | 0 | 0 | 4 |
| 45,000 | 0 | 0 | 3 |
| 50,000 | 0 | 0 | 3 |

**40,000** is the lowest value tried that leaves every dealable answer three everyday words, one for each stage. Words it adds over 30,000 are still ordinary ones, such as 냅킨, 맨발, 해장국 and 배추김치.

**Result.** 712 of the 2,012 lists changed and 1,229 words containing their answer were removed; the shortest list still has 30 words. **No dealable answer keeps fewer than three everyday words above 95.0**, so there is none to name; the two lowest have exactly three and the most have 16. Among the answers that are not dealt, 396 have no everyday shortlist word above 95.0. 372 of those have no shortlist word above 95.0 at all once words containing the answer are left out.

Shortlist words at 95.0 or more, before and after. The words below 95.0 keep their order, apart from 피바다, which leaves the list of 바다.

| answer | before | after |
| --- | --- | --- |
| 안방 | 방 큰방 건넌방 사랑방 마루 안채 부엌 작은방 골방 대청마루 | 방 사랑방 마루 안채 부엌 큰방 건넌방 작은방 골방 대청마루 |
| 모내기 | 벼 벼농사 볍씨 | 벼 벼농사 볍씨 |
| 바다 | 육지 짠물 동해 대양 서해 해양 해협 앞바다 근해 지중해 원양 연해 심해 먼바다 인도양 다도해 | 육지 동해 대양 서해 해양 해협 근해 지중해 원양 연해 심해 인도양 다도해 짠물 |
| 김치 | 배추 김장 반찬 고춧가루 음식 양념 깍두기 동치미 채소 배추김치 피클 절임 나물 찌개 찜 장아찌 | 배추 김장 반찬 고춧가루 음식 양념 깍두기 동치미 채소 피클 절임 나물 찌개 찜 장아찌 |

이앙기 and 논매기 were never on the shortlist of 모내기. They came from the automatic clue, which used to show the closest unused word of `nearest`.

**Automatic clue.** The engine now takes the first unused shortlist word at 95.0 or more. With none left it takes the highest-scoring unused shortlist word, then the closest unused word that does not contain the answer. Games on the original 500-answer table still show the closest word, so their golden records replay unchanged. The engine knows the everyday words only by the order of the list: a computer presenter past its first hint picks among the first six that fit, so it can still give a rarer one where fewer than six everyday words are left unused, as for 4 dealable answers from the start.

**Digests after T434.** `association.json.gz` `fc1ebde2b1acc37ef12fec3b210f6c2a950504148b3d30bbdc4c60d247580d05`, `scores.manifest.json` `0e4eb4e7efd39dc014a963aadad0c4530460a704f05f3d47444ae1eb39f81d23`. To try another `EVERYDAY_RANK`, first restore both files from `ba896972`, because `apply` keeps the order it finds inside each part.

## Screening new answers (T436)

`screen_answers.py` repeats the search for new answers on two inputs: the evidence already recorded, and newly built score columns. It changes no score, catalogue or edition. Standard library only.

**Rules.** A hint qualifies when it scores above 95.0 and does not contain the answer; exactly 95.0 does not count, and a shorter word inside the answer does. It is everyday when its place in the vocabulary is under `EVERYDAY_RANK` or it is an answer of the current edition ([Everyday words](#everyday-words-for-computer-presenters-t434)). A target never makes a hint everyday. A target is `priority` with at least ten everyday qualifying hints, `general` with at least ten qualifying hints in all, and `below` otherwise. Targets already in the current edition are named and left out of every count. In this section the current edition, `--current`, is `editions/expanded-2012-v2-tenths`, the one the record was made on: it gives the hint order and the catalogue. It left the tree with T444, so [restore it](#selected-release-expanded-2112-v2-tenths-t444) first.

### The supplied scores

```sh
python3 apps/server/word-data/screen_answers.py record
python3 apps/server/word-data/test_screen_answers.py
```

`record` reads `spec/reports/261216-word-expansion.tsv` and `spec/ideation/done/word-expansion.md` and the current edition's word table (not its scores). It reports every row whose counts, group, hint scores or everyday split do not follow from its own hints, and every reviewed answer, count or example of the record that the TSV does not have. It exits 1 on any mismatch. The TSV lists only qualifying hints, so this checks the examples and counts; it cannot screen a new word.

Result on 261216: 4,688 targets (100 reviewed, 485 other priority, 72 general only, 4,031 below), so 657 pass the general rule and 585 of them have priority. All 100 reviewed answers and their 1,000 examples match: **0 mismatched or missing**.

### Newly built columns

The columns are a score-shard folder of their own, outside the release folders: one `u16` cell of tenths per hint and target, the hint words exactly those of the current edition in its order. Write `scores.bin` (little-endian, hints × targets, a target's own word at 1000) and `association.json.gz` (`{"words": [...], "answers": {"<target>": {}, ...}}`, keys in column order) into a work folder, then:

```sh
python3 apps/server/word-data/score_shards.py shard --data <work>/columns --out <work>/new-columns --edition new-columns --cell u16
python3 apps/server/word-data/screen_answers.py screen --columns <work>/new-columns --out <work>/screen.tsv
```

`screen` prints both counts, and the TSV lists for each new target its everyday and other qualifying words with scores, priority first. It refuses an incomplete or altered folder, half-point cells, a score above 100.0, a 100.0 anywhere but the target's own word, another vocabulary or order, targets that are the same word after NFC normalization and removing spaces, and an `--out` inside `word-data/`. Add `--evidence spec/reports/261216-word-expansion.tsv` to report every hint of a listed answer that differs from the TSV, and every reviewed answer the columns lack. A run over the 2,012 columns of the current edition took 39 seconds and 0.8 GB (measured 261216); they give 고무 2, 양궁 5, 모내기 7 and 안방 13 qualifying hints, the counts above.

`extend_edition.py build` scores new answers in tenths from the sources, as columns of a whole edition. An edition with added hint words has another vocabulary and is refused here; `extend_edition.py check` passes the rows of the earlier words to `screen()` instead.

## Dictionary headwords for new hints (T437)

`hint-headwords.tsv.gz` lists the headwords of 우리말샘 and 표준국어대사전 that can become hint words under GAMES-30. It is an input of `expanded-2112-v2-tenths`; no game reads the list itself. `--table` below is the earlier edition's, [restored](#selected-release-expanded-2112-v2-tenths-t444) from Git.

```sh
python3 apps/server/word-data/headwords.py build --opendict <우리말샘 XML folder> --stdict <표준국어대사전 XML folder> \
  --vectors cc.ko.300.vec.gz --table apps/server/word-data/editions/expanded-2012-v2-tenths/association.json.gz \
  --pronouns <MeCab-Ko-Dic>/NP.csv
python3 apps/server/word-data/test_headwords.py   # small inline XML, under a second
```

Standard library only. The run took 4 minutes and 1.5 GB (measured 261216), and a second run gave the same bytes (`2d9bb055…d2fb`). It prints every number below.

**Sources.** 우리말샘 (National Institute of Korean Language), XML export of 2026-06-02, and 표준국어대사전 (National Institute of Korean Language), XML export of 2019-06-25 from `spellcheck-ko/korean-dict-nikl-stdict` commit `3bac2835`. Both are [CC BY-SA 2.0 KR](https://creativecommons.org/licenses/by-sa/2.0/kr/). `source-versions.json` has a digest of each file list. The list holds words, spaced forms and entry numbers only, never a definition or an example. An entry number opens its 우리말샘 page at `https://opendict.korean.go.kr/dictionary/view?sense_no=<number>`.

**Rules.** An entry passes when all of these hold:

1. It is a single word or a phrase (구), not a proverb or idiom.
2. Its label names a noun, pronoun or numeral, mixed labels such as `관·명` included, or it is a 구 without a part of speech. Bound nouns (의존 명사) and single words without a part of speech, which are roots, do not pass.
3. A sense with such a label is general, so not dialect, North Korean or archaic.
4. Its game form is 1 to 15 Hangul syllables. The game form drops spaces, hyphens, `^` and the homonym number. A headword with `·`, brackets or a letter does not pass.

A game form with a passing entry and a vector of its own in the source vectors is a row.

**Several entries, one row.** Homonyms, the separate senses of 우리말샘 and the two dictionaries often give one game form. They become one row with the numbers of every passing entry, all their parts of speech and each different spaced form. An entry that does not pass is not listed, even beside one that does. One form has two spaced forms: 과속방지턱, as `과속 방지 턱` and `과속 방지턱`.

| column | content |
|---|---|
| `form` | the game form |
| `status` | `added`, or `supported` for a word of the current vocabulary that is listed only for its spaced form |
| `spaced` | the fully spaced forms, `\|` between different ones; a space or `^` of the headword is a space, a hyphen is nothing |
| `sources` | `opendict:<target_code>` and `stdict:<target_code>` of every passing entry |
| `pos` | 명사, 대명사, 수사 and 구 |
| `place` | 0-based line of the form in the vectors file after its header; the rows are in this order |
| `everyday` | 1 when `place` is under 205,719, the place of 양조위, the last everyday word of the current vocabulary (`EVERYDAY_RANK`) |

### Counts (measured 261216)

1,204,559 entries of 우리말샘 and 434,240 of 표준국어대사전 give 978,793 distinct game forms, 169,210 of them with a vector. Each form is counted once:

| game forms | count | ten examples |
|---|---:|---|
| already supported | 91,800 | 2,951 of them have a spaced form and a `supported` row: 증권거래소, 가정폭력, 추수감사절, 하프타임, 경제예측, 상업은행, 의료행위, 임의동행, 중재조항, 외화예금 |
| **added** | **68,234** | 너, 그녀, 누구, 무엇, 이것, 버스정류장, 택시기사, 버스터미널, 버스기사, 자기소개서 |
| proverb or idiom | 14,277 | 말 그대로, 군침(이) 돋다, 눈(에) 띄다, 떡심(이) 좋다, 바다(와) 같다, 사람(을) 잡다, 숙향전이 고담(古談)이라, 오금(이) 뜨다, 적삼 벗고 은가락지 낀다, 촌놈에 관장(官長) 들었다 |
| other part of speech | 119,913 | 있다, 는, 모든, 다른, 또는, 를, 또한, 함께, 그리고, 따라 |
| only dialect, North Korean or archaic senses | 107,741 | 및, 또, 떨어짐, 즉, 전에, 어느, 되지, 늘, 쉬운, 딱 |
| not Hangul or over 15 syllables | 2,176 | ㅣ, 공무원^노동조합^관련^해직^공무원^등의^복직^등에^관한^특별법에^의한^인사^사무^처리^규칙, 당신의 질문에 전생은 이렇게 대답합니다, 릴레이셔널^데이터베이스^관리^시스템, 보부아지의 클레르몽 백작 영지의 관습법, 수카르노·하타^국제공항, 약식^절차에서의^전자^문서^이용^등에^관한^법률, 이화^여자^대학교^사범^대학^부속^중학교, 캐츠·무디^대수, 폰타나·마손^염색 |
| no vector | 574,652 | 가가대소, 구조주의미술, 대소중, 문의마을에가서, 비효시험, 스탠드앤드다운포지션, 옆걸음, 자궁경질상부, 지형류, 파아지변화 |

- A form that is left out counts under the last of the checks that any of its entries reached. 및 is an adverb, but 우리말샘 also has it as a dialect noun and numeral, so it counts under the dialect reason.
- Examples of the two reasons about part of speech and senses are the most common words. The others are spread over the list.
- Of the added words, **9,113 are everyday** and **39,127 have a spaced form**. 39,106 are only phrases and 28,985 only nouns; the other 143 have a pronoun, a numeral or a mix. 57,353 are only in 우리말샘, 1 only in 표준국어대사전 and 10,880 in both.

**Against the planning probe.** The probe counted 39,893 new noun-like forms, 37,730 with a general sense. This list has 68,234, 81% more than the second number. The difference is phrases. 우리말샘 gives a 구 no part-of-speech element at all, while 표준국어대사전 writes `품사 없음`, and 29,657 added phrases are only in 우리말샘. Without them the list has 38,577 words, 2% more than the probe, and its 9,449 remaining phrases match the probe's 9,501 forms with a space or `^`. GAMES-30 admits a phrase of either dictionary, so they stay. The places of the nine example words equal the probe's.

**Known effect of the rules.** Some rare nouns are spelled like a common word of another kind: 그래서 is a flaw in leather (*grasser*), and 두고, 말고 and 모여 are nouns too. They pass, but their vector describes the common word. 그대로, 여기에 and 좀더 also pass as listed headwords.

**Pronouns of MeCab-Ko-Dic, a cross-check.** Of the 342 words of `NP.csv`, 177 were already supported, 47 are added, 71 are in a dictionary but left out (걔, 그게, 너거, 쟤 …) and 47 are in neither (걔네, 너네, 누구나, 자기자신 …). `NP.csv` admits nothing by itself.

## Evidence of the added hint words (T440)

`added_cues.py` prepares everything the shipped profile reads for the 68,234 `added` words of `hint-headwords.tsv.gz`, from the files that the 165,038 reference words came from. It changes no score, edition or prepared file. The result is a work folder outside the repository, the input of the next edition.

```sh
python3 apps/server/word-data/added_cues.py make --work <work folder> \
  --vectors cc.ko.300.vec.gz \
  --nouns NNG.csv Foreign.csv NNP.csv Group.csv Place.csv Wikipedia.csv Person.csv \
  --dictionary krdict.zip --gloss-model e5.onnx --gloss-tokenizer tokenizer.json \
  --prepared <prepared dir> --stdict <표준국어대사전 XML folder> --wiktionary kowikt.jsonl.gz \
  --links <folder of the kowiki-20261201 dumps> \
  --corpus wiki/train-0.parquet wiki/train-1.parquet wiki/train-2.parquet \
  --cloze-model <KLUE RoBERTa folder> --cloze-cache <assembled cache>
python3 apps/server/word-data/added_cues.py report --work <work folder>   # checks every digest, prints the tables below
python3 apps/server/word-data/test_added_cues.py                          # a small made-up corpus, under a second
```

`--stage` picks from `vectors`, `dictionary`, `glosses`, `graphs`, `text` and `cloze`; all run by default. Use it when one Python has pyarrow and onnxruntime and another has torch. Run the stages one after another, because they share one manifest. A finished stage is kept while its sources and outputs have the recorded digests, so the same command continues an interrupted run. Another list, vocabulary or set of answers needs a new folder.

**The folder** is 1.7 GB. Its vocabulary is the reference words, then the added words in list order. Each file has both parts, so `added_cues.read_sources(folder, targets)` gives it to the library as one `Sources` with `reference = 165038`. `added-cues.manifest.json` has the digest of the list, of every source and of every output:

> `8d1d9adeeb5608013466f287b5b283168c9fa18d97059d9b9b16d9872675cd97`

That is the SHA-256 of the manifest. A second full run in another folder gave the same manifest byte for byte, so every output can be made again.

**How each input is made.** The rules are those of the reference words ([library README, "Add hint words"](../../../word-similarity/README.md#add-hint-words)):

| input | source | rule for an added word |
|---|---|---|
| word vector | fastText | its own line of the file, as a unit vector |
| definitions, relations, categories, gloss vectors | Korean Basic Dictionary (`krdict.zip`), E5 | 명사 entries only, as for the reference words. Added texts are encoded apart from the reference ones |
| sentence lists, articles | Korean Wikipedia `20231101.ko` | the token stands for it, whatever reference word the token also stands for. A sentence keeps the reference's number, and one without a reference word has none |
| dictionary links | Korean Basic Dictionary, 표준국어대사전, Korean Wiktionary | from its noun entries to reference words |
| page links | Wikipedia dumps of 2026-12-01 | from the articles titled with it to reference words; nothing links to it |
| masked-word rows | `klue/roberta-base`, template and neutral cue of `word_similarity.directional` | one value for each of the 2,112 answers, in batches without reference words |

**The reference words' evidence did not move.** Each stage makes the reference part again and stops when it differs from the prepared one (measured 261216):

| compared with | equal | different |
|---|---:|---:|
| vocabulary of the edition, in order | 165,038 words | 0 |
| sentence lists and counts of the prepared shards | 165,038 words, 17,320,234 sentences, 79,018,501 memberships | 0 |
| prepared graphs: basic, standard, wiktionary, wikilinks | 137,300 + 961,645 + 113,078 + 3,615,710 links | 0 |
| gloss vectors of the earlier search (T436), not a check of the script | 34,007 senses | 0 |
| masked-word cache, the 11 control answers | 11 × 165,038 = 1,815,418 cells | 0 |
| masked-word cache, all its 2,012 answers | 332,056,456 cells | 0 |

As a check of the whole folder, 53 answers (the 11 controls, 40 drawn at random, 버스 and 택시) were scored through `read_sources`: 0 of their 8,747,014 reference cells differ from `expanded-2012-v2-tenths`.

Two details of the masked-word rows were needed for that. The study multiplied a sum of token values by 1 / tokens, while the library divides it, and for three tokens the last digit can differ; the first 500 answers follow the study, the later ones the library. The model has no tokens for 19 answers (튤립, 펭귄, 스낵, 꽈배기 …). All their hints have one flat value, so an added hint gets that value too and this channel ranks nothing for them.

### Coverage of the added words

| evidence | added words that have it | share | median among them |
|---|---:|---:|---:|
| word vector | 68,234 | 100% | |
| masked-word row | 68,234 | 100% | 2,112 answers |
| sentences | 62,223 | 91.2% | 14 sentences |
| articles (first 10,000 characters) | 62,248 | 91.2% | 10 articles |
| page links | 14,193 | 20.8% | 9 links |
| dictionary links | 3,332 | 4.9% | 5 links |
| definition and gloss vector | 1,066 | 1.6% | 1 sense |
| dictionary relation | 107 | 0.2% | 1 relation |
| **vector and masked-word row alone** | **5,613** | 8.2% | |

| word | definitions | relations | sentences | articles | dictionary links | page links | masked-word rows |
|---|---:|---:|---:|---:|---:|---:|---:|
| 버스기사 | 0 | 0 | 119 | 94 | 0 | 0 | 2,112 |
| 버스터미널 | 0 | 0 | 244 | 203 | 0 | 0 | 2,112 |
| 버스정류장 | 0 | 0 | 169 | 145 | 0 | 0 | 2,112 |
| 택시기사 | 0 | 0 | 534 | 447 | 0 | 0 | 2,112 |
| 너 | 0 | 0 | 8,197 | 5,340 | 0 | 5 | 2,112 |
| 그녀 | 0 | 0 | 45,791 | 15,135 | 0 | 9 | 2,112 |
| 누구 | 0 | 0 | 4,984 | 3,821 | 0 | 9 | 2,112 |
| 무엇 | 0 | 0 | 3,847 | 2,983 | 0 | 0 | 2,112 |
| 이것 | 0 | 0 | 42,575 | 24,562 | 0 | 0 | 2,112 |

- No input is missing for all added words. One signal has nothing for them: **compound head**, because MeCab-Ko-Dic lists the parts of none of the 68,234 (`compounds.json` holds the reference words' alone).
- The dictionary readers take 명사 entries. A pronoun, a numeral or a phrase therefore has no definition and no dictionary link, even where the dictionary has an entry for it. 우리말샘 is not among the profile's sources and was not read.
- Only the joined spelling counts in the text: a sentence with `버스 기사` counts for 버스 and 기사 as before, not for 버스기사.
- 250,582 sentences hold added words alone. They have no number and count nowhere.

### Inputs and run times

The vectors, noun files, `krdict.zip`, E5 files, three Wikipedia files, prepared dir, 표준국어대사전 and the cache are the files [listed for the candidate build](#inputs-by-version-and-digest) and in `source-versions.json`; their digests came out the same. The others:

| input | version | SHA-256 |
|---|---|---|
| `hint-headwords.tsv.gz` | T437 | `2d9bb055c1e8e936a0866408e70e06cf2d65cc885a340ae3af9843bef8d1d2fb` |
| `answers.txt`, 2,112 answers | T439; the table's 2,012 first, then the new ones | word order `b4ce746de6fb05077abec9c58b90ee3b79af9c7249a27613d77b883af2c39286` |
| `kowikt.jsonl.gz` | Korean Wiktionary, 2026-11-01 dump | `09d515e5f601058d0548c5cc712bf8c20b13ea6d68e5a075476ae43eb24de250` |
| `kowiki-20261201-page.sql.gz` | Wikipedia dump | `a63892eb028e0b4609fb68b2b628eb7b367768ecb656bd9996419b6ad8d3c610` |
| `kowiki-20261201-redirect.sql.gz` | Wikipedia dump | `c434915d12bcea0870bee400f7cb4e4c2820969f6e6e0fb0f189deb232375adf` |
| `kowiki-20261201-linktarget.sql.gz` | Wikipedia dump | `a21709e92321ee92982360f7c1f17f28e104ccfac05f7626577149e948ee57e3` |
| `kowiki-20261201-pagelinks.sql.gz` | Wikipedia dump | `c284a55f6d49975978acfea3fcec298b3cb55a4678defa3b694627d707fb106a` |
| `model.safetensors`, `tokenizer.json` | `klue/roberta-base@02f94ba5` | `0833ea5b78f6d45cc713d097ebd8206d30c892ddbb46ae6c6122aae2efcb7c59`, `66ac6204e18a45fa724fca7d44bc5f450881aa4c34f6352ddf27ada2294f07d3` |

Run times on 12 CPU threads and one RTX 2080 Ti (measured 261216): `vectors` 53 s, `dictionary` 44 s, `glosses` 100 s, `graphs` 216 s, `text` 97 s on 10 processes, `cloze` 189 s, 12 minutes in all. A run with everything finished takes 23 s. The CPU stages used Python 3.10 with NumPy 1.26.4, SciPy 1.15.3, onnxruntime 1.23.2 and pyarrow 25.0.1, and `cloze` Python 3.11 with NumPy 2.4.6, SciPy 1.17.1, torch 2.6.0+cu124 and transformers 4.57.6.

## The 2,112-answer edition: `expanded-2112-v2-tenths` (T441)

This edition holds every pair of `expanded-2012-v2-tenths` unchanged, the 100 new answers and a scored row for each of the 68,234 added hint words: 233,272 rows × 2,112 columns in tenths. The sources, weights and curve are those of the edition it extends, so it is checked against that one cell by cell (GAMES-31). It is the [selected release](#selected-release-expanded-2112-v2-tenths-t444) since T444. `build` and `check` read the earlier edition, which has to be restored first.

**Make it again.** The evidence folder is the one of [`added_cues.py`](#evidence-of-the-added-hint-words-t440).

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
python3 apps/server/word-data/extend_edition.py build --cues <evidence folder> --out <work>/columns   # 4.5 minutes on 6 processes
python3 apps/server/word-data/score_shards.py shard --data <work>/columns --out apps/server/word-data/editions/expanded-2112-v2-tenths --edition expanded-2112-v2-tenths --cell u16
cp <work>/columns/scale.json apps/server/word-data/editions/expanded-2112-v2-tenths/
python3 apps/server/word-data/extend_edition.py check --edition apps/server/word-data/editions/expanded-2112-v2-tenths    # 1.5 minutes, needs the earlier edition
python3 apps/server/word-data/extend_edition.py report --edition apps/server/word-data/editions/expanded-2112-v2-tenths   # the tables below
python3 apps/server/word-data/test_extend_edition.py      # a tiny edition of a made-up language, 2 seconds
```

`build` scores the whole matrix through the new path, earlier pairs included, with the step edges in the earlier edition's `scale.json`. It then copies the earlier cells from the earlier edition. The scored ones serve only to show that the new rows and columns are on the same scale: more than 1 difference in 100,000, or one across 95.0, stops the build.

| file | SHA-256 |
|---|---|
| input: `scores.manifest.json` of `expanded-2012-v2-tenths` | `0e4eb4e7efd39dc014a963aadad0c4530460a704f05f3d47444ae1eb39f81d23` |
| input: `hint-headwords.tsv.gz` | `2d9bb055c1e8e936a0866408e70e06cf2d65cc885a340ae3af9843bef8d1d2fb` |
| input: `added-cues.manifest.json` | `8d1d9adeeb5608013466f287b5b283168c9fa18d97059d9b9b16d9872675cd97` |
| input: `word-similarity/profile.json` | `de38a0d6c284ca7b01cc9375619d392f84d73cfab8b3e981af915ff209684ca6` |
| result: `association.json.gz` | `e7385aca82b1258bea9ef6162246c5b56a351643b5c9886c4af2978c0e1117e0` |
| result: `scores.manifest.json` | `1e3c1461fa3a21d094c16f0f500714c263ec56438b0af2ba40a5991b3c9d2d55` |
| result: `scale.json` | `e176505c9987b426ab10dd4bba36279f8433cc66d1c3a12386519f9b3edd3530` |

A second full build gave the same `scores.bin`, `association.json.gz` and `scale.json` byte for byte (Python 3.10, NumPy 1.26.4, SciPy 1.15.3).

**The word table** has the shape of the earlier ones and two more fields:

| field | content |
|---|---|
| `words` | the 165,038 earlier words in their order, then the added words, most frequent first |
| `answers` | the 2,012 earlier answers in their order, then the 100 in the order of `answers.txt`; this is the column order |
| `spaced` | game form → its fully spaced patterns, `{"버스기사": ["버스 기사"], …}`: 42,078 forms, 39,127 added and 2,951 earlier ones |
| `added` | `{"first": 165038, "everyday": 9113}`: the first added row, and how many rows from there are everyday words |

- `nearest` is made again over all rows for every answer, by the builder's own length rule (985 hints instead of 697), by tenths and then by association. In 40 earlier lists two neighbouring earlier words with the same score changed places, because their associations are equal but for the last digits.
- `botHints` of an earlier answer is copied. A new answer gets its list from `bot_clues.py` over the earlier words, ordered by the rule of `presenter_hints.py`, so no list names an added word. The same path makes all 2,012 earlier lists again exactly. Read by eye, the new lists follow the intended sense, homonyms included: 불 → 화재, 길 → 도로, 방 → 침실, 술 → 소주.
- `scale.json` names the inputs, the steps, the differing cells and `dealt`, the dealt answers in column order.

### Checks (measured 261216)

| check | result |
|---|---|
| earlier cells against `expanded-2012-v2-tenths` | 332,056,456 compared, **0 differ** |
| 100.0 | at each answer's own cell and nowhere else |
| earlier cells scored again beside the added words, all 2,012 answers | 332,056,456 compared, **4 differ, each by 0.1, none across 95.0** |
| the 11 control answers of the search among them | 1,815,418 compared, 0 differ |
| the 100 new answers against `spec/reports/261216-word-expansion.tsv` | **0 mismatches** in words, scores and counts; 10 everyday hints at least |
| cells above the largest association of the earlier scale | **0 clipped at the top step** |

- The 4 cells are 여기저기 → 공기 (75.2, scored 75.3), 이담 → 마루 (31.7, 31.6), 납득 → 구급상자 (26.8, 26.9) and 딜레마 → 코뿔소 (29.8, 29.9). The edition keeps the shipped value. The whole bank was compared instead of a sample, so there is no seed.
- 19 new cells lie on the edge of a half-point step: the scorer works in float64 and the scale in float32, and the rounding crossed the edge. They take the nearest tenth of their step.

### Added hint words

No word was cut: all 68,234 fit the staged limit. They have **392 cells above 95.0**, in 315 rows; 270 of these cells belong to everyday words. The highest is 스시 → 초밥, 98.1. In 142 of the 392 the word contains the answer (운전면허증 → 운전면허), so it can be typed but does not count for the deal.

| best score of an added row | least | 5% | 25% | median | 75% | 95% | most |
|---|---:|---:|---:|---:|---:|---:|---:|
| over the 2,112 answers | 14.2 | 39.4 | 64.6 | 80.7 | 84.8 | 90.6 | 98.1 |

| word | three closest answers | 버스 | 택시 | 정류장 |
|---|---|---:|---:|---:|
| 버스기사 | 버스 87.8 · 운전기사 86.8 · 택시 84.1 | 87.8 | 84.1 | 52.5 |
| 버스터미널 | 터미널 95.2 · 고속버스 90.7 · 버스 90.6 | 90.6 | 78.5 | 89.5 |
| 버스정류장 | 정류장 94.0 · 버스 90.7 · 시내버스 89.8 | 90.7 | 83.3 | 94.0 |
| 택시기사 | 택시 92.8 · 손님 85.1 · 집주인 84.5 | 70.7 | 92.8 | 45.5 |
| 너 | 사랑 87.1 · 마음 85.5 · 집 84.4 | 48.4 | 52.0 | 41.0 |
| 그녀 | 사랑 88.8 · 어머니 87.7 · 결혼 86.0 | 50.5 | 61.0 | 34.9 |
| 누구 | 사랑 84.0 · 마음 83.8 · 가족 83.6 | 61.6 | 43.3 | 50.1 |
| 무엇 | 마음 84.9 · 사랑 84.3 · 문제 83.9 | 48.6 | 31.4 | 7.8 |
| 이것 | 문제 83.4 · 시간 83.1 · 점 83.0 | 59.4 | 51.7 | 43.7 |

운전 is not an answer, so it has no column. No pronoun starts guessing for any answer. Most added words have no dictionary definition or link ([coverage](#coverage-of-the-added-words)), and the common path gives them no substitute for it.

### Answers that can be dealt (GAMES-22)

**540 of the 2,112 answers**: the 435 of the earlier edition, the 100 new ones and 5 earlier answers that reach ten through one added word each. The list in column order is `dealt` in `scale.json`; its digest (`score_shards.digest_words`) is `6b5bc1c393a3111a16a2de7c87269ef30891828031f66c4b88264980e802789f`. Reading `nearest` from the front, as the engine does, gives the same answers as a scan of every cell.

| newly dealt | hints that count | the added word among them |
|---|---:|---|
| 우동 | 10 | 좌동 95.1 |
| 에스프레소 | 10 | 카페라테 96.0 |
| 프린터 | 10 | 복합기 95.4 |
| 동메달 | 10 | 국가대표 95.1 |
| 운동장 | 10 | 헬스장 95.1 |

**버스기사 does not count for 버스**: it contains the answer, and it scores 87.8. The 22 hints that count for 버스 are 자동차 교통 운행 노선 트럭 터미널 전철 택시 급행 리무진 대중교통 환승 승객 기차 정류장 승용차 운임 노선도 정거장 교통수단 정류소 승합차. 좌동 ("the same as at left") for 우동 is noise of the text evidence that the rule counts all the same.

**Play on this edition.** [The play record](editions/expanded-2112-v2-tenths-play.md) (T443) repeats every table of the earlier edition's record beside the earlier figures, adds the 100 new answers and the added hint words that start guessing, and ends with the verdict `switch`.

### Size

| | bytes |
|---|---:|
| scores, 15 shards of at most 15,887 rows (67,106,688 bytes) | 985,340,928 |
| tracked edition folder | 992,396,608 |
| staged `dist/word-data` with this edition alone beside the original table | 1,076,661,625 |
| `STAGED_BYTES_LIMIT` | 1,200,000,000 |

The staged size is the sum of the files when T441 built the edition. [Selected release](#selected-release-expanded-2112-v2-tenths-t444) has the size `stage:data` measured, with the play record of T443 included. In Git the new edition adds about 604 MiB of compressed objects.

`STAGED_BYTES_LIMIT` in `extend_edition.py` is a site choice: it bounds the growth of the api image to about 450 MB over the 752,685,875 bytes staged before. No harder limit is near: the repository host takes files under 100 MiB and pushes up to 2 GiB. The free disk of the VPS is not recorded here, so look at it before the rollout. When a longer list goes over the limit, `build` keeps the most frequent added words that fit and prints how many.

## Earlier decision: v2 after the v3 trial (T430)

The candidate `expanded-2012-v3` was rejected and the game kept `expanded-2012-v2` with engine version 7. Nothing in the game changed: no edition folder, engine file or golden record.

**Why.** T429's [verdict](association-results.md) is fail. The candidate misses the public examples, reverses one everyday ordering (도마: 칼 below 접시) and leaves 고무 not dealable. Its independent human test has no judgement.

**Cross-check (2026-12-16).** The digests T429 recorded match the files on disk in all 66 comparisons, with none missing: the 38 build inputs (profile `4a858cec…` among them), the three report scripts, the frozen cases and orderings, the four evidence files, and both editions' manifests, tables and shards. Running `association_report.py decide` again on that evidence gives `association-results.json` byte for byte (exit 1).

**Checks.** `word-compass.test.ts` (which replays the golden records), `word-compass.edition.test.ts`, `word-data.test.ts` and `word-release.test.ts`: 60 tests passed. `word-compass.record.test.ts` only writes the records and was skipped. `golden.test.ts` and `golden-record.test.ts`: 14 passed. The typecheck passed.

**What another trial needs.** A new candidate from a changed, frozen profile, because this one fails whatever the human test would say. It passes only with all of the following (GAMES-31, GAMES-20, GAMES-22):

- 활 and 화살 each beat 농구 and 탁구 for 양궁, 천연고무 beats 플라스틱 for 고무, and the direct clues gain points.
- No everyday ordering reversed, and both 양궁 and 고무 dealable (five other words at 95%).
- Human judgements for the 48 frozen comparisons ([blind sheet](association-check.md#collect-the-judgements)), with higher agreement than v2, direct clues improving, indirect clues at least as well told from weak ones, and no larger share of weak controls at 95%. None has been judged or scored, so the test is still unused.
- Complete verified data, six consecutive deals without a repeated word, and `normal` bots inside 45–55% with the levels in order.
