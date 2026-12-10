# Hidden Word association data

The answer pool in `answers.txt` lists 2,012 distinct envelope answers: the original 500 in their stable order, then 1,512 curated everyday nouns. `scores.bin` and `association.json.gz` still hold only the original 500 answer columns; the added answers get their columns when the matrix is rebuilt and stored as shards (see Score shards). The builder reads the full Korean fastText vocabulary and keeps the 165,038 supported common and proper nouns listed by MeCab-Ko-Dic. When a noun lacks a vector and appears as a marked constituent of compounds with vectors, the builder averages those compound vectors. The constituent `차렵` uses the vector for `차렵이불`.

`association.json.gz` stores the vocabulary, each answer's closest hints, and a separate ranked shortlist for computer presenters. The builder stores each half-point percentage as a byte from 0 to 200 in `scores.bin`. The server reads each hint's row on demand and reuses a fixed set of buffers; the matrix is never resident whole.

## Score shards

The matrix has one row per supported hint word and one byte per answer, in the order of `association.json.gz` (`words` and the keys of `answers`). Column order is part of the format. The original edition is the contiguous `scores.bin` (500 columns, 82,519,000 bytes). A larger matrix is an edition folder written by `score_shards.py`:

```text
editions/<id>/association.json.gz   the table the rows belong to
editions/<id>/scores-0000.bin …     raw rows [first, first + rows), no header, uneven lengths allowed
editions/<id>/scores.manifest.json  written last; no manifest, no edition
```

A shard is strictly smaller than 64 MiB (`rows = (64 MiB − 1) // width`, so 33,354 rows at the current width of 2,012) and so is far from the repository host's 100 MiB limit. The manifest records the format and version, the edition id, the rows, width and total bytes, SHA-256 digests of the vocabulary order, the answer order and the table file, and per shard its first row, row count, file name, byte size and SHA-256. The writer fills a temporary sibling folder, writes the manifest last and renames the folder into place; an existing edition is never replaced.

**Expected size for 165,038 × 2,012:** 332,056,456 raw bytes in 5 shards, four of 67,108,248 bytes (33,354 rows) and one of 31,622 rows, 63,623,464 bytes, plus the 1–2 MB table. Run `score_shards.py size --rows 165038 --width 2012` for the figure.

```sh
python3 apps/server/word-data/score_shards.py shard --data <folder with scores.bin> --out apps/server/word-data/editions/<id> --edition <id>
python3 apps/server/word-data/score_shards.py verify apps/server/word-data/editions/<id>   # sizes, digests, no stray or missing shard
python3 apps/server/word-data/score_shards.py check-sizes apps/server/word-data --tracked   # fails on any tracked file of 100 MiB or more
python3 apps/server/word-data/score_shards.py selftest
```

`openWordData(dir)` in `src/match/word-data.ts` reads either layout: the manifest and shards when `scores.manifest.json` is there, else `scores.bin`. Both answer `byte(hint, column)` the same way, synchronously, from a 128-row cache over open file handles. It checks the table's vocabulary and column order against the manifest, every shard's size and, unless told not to, its checksum while opening (measured: 82 MB in about 0.25 s, so about 1 s for 330 MB). A truncated, missing, reordered or foreign shard stops the open with every handle closed, and a failed row read leaves its cache slot empty.

Local development, the packaged server and the container share this layout: `pnpm stage:data` copies the table, `scores.bin`, `editions/` and the licenses into `dist/word-data`, and the api image's existing `COPY dist` carries them. `source-versions.json` travels with them for the attribution of the derived data (CC BY-SA 3.0, below).

## How clues are scored

The broadcast describes meaning overlap, co-occurrence and relationships. Its exact model and coefficients are unverified. This implementation estimates them from published clues. [Broadcast scoring evidence](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261203-hidword.md)

Each hint gets one similarity S, the sum of non-negative weights times nine signals: Korean fastText cosine, sentence co-occurrence, shared Wikipedia articles (each article gives a smaller vote as its number of distinct nouns grows), the indirect path through the nouns in the answer's definitions (나무 → 식물 → 삼투압), compound heads, and, per dictionary sense of the answer, the gloss similarity, the definition vector, the lexical relation and the definition anchors. Every signal passes one global rarity transform that is the same for all answers, so more evidence on any signal never lowers S.

A homonym answer scores a hint by its closest sense: the sense-bound signals are computed per dictionary sense and the largest S counts. Word-level signals cover senses the dictionary lacks.

One non-decreasing curve turns S into the percentage, and the exact answer scores 100%. There is no transition gate, cap, penalty, per-clue correction or reviewed-clue floor, so the number of hints at 95% or more differs per answer (least 0, median 2, most 56; 59 of the 500 answers have none).

The weights and the curve are fitted together on the 54 scoreable broadcast clues, with weights bounded at 0 and a ridge toward equal weights chosen by whole-answer held-out error. The fit sees no single clue's correction. The 54 clues cannot tell the nine weights apart, so they stay near equal (0.085 to 0.128).

Computer presenters draw from familiar dictionary nouns, envelope words, and transparent compounds in the answer's definition. The shortlist favors concrete characteristics and words associated with the intended dictionary sense. Related envelope words help distinguish meanings such as 북 the instrument and 북 as a direction. Later hints also favor words whose scores narrow the plausible answers given the clues already shown. [Reviewed clues](reviewed-clues.tsv) raise a word's relevance as a presenter hint only and never a score.

## Checks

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

- Korean vectors are from fastText's CC and Wikipedia model. The derived association data is provided under CC BY-SA 3.0. [Model and authors](https://fasttext.cc/docs/en/crawl-vectors.html) · [License](https://creativecommons.org/licenses/by-sa/3.0/)
- Noun entries are from the MeCab-Ko-Dic seed dictionaries listed below at `df15a487444d88565ea18f8250330276497cc9b9`. [Dictionary](https://github.com/erip/mecab-ko-dic/tree/df15a487444d88565ea18f8250330276497cc9b9/seed) · [License](LICENSE-MeCab-Ko-Dic)
- Glosses and lexical relationships are from the National Institute of Korean Language's Korean Basic Dictionary JSON release dated 2026-11-19. [Dictionary export](https://krdict.korean.go.kr/download/downloadPopup)
- The co-occurrence corpus uses all three `20231101.ko` parquet shards of the Korean Wikipedia snapshot. [Korean corpus](https://huggingface.co/datasets/wikimedia/wikipedia/tree/main/20231101.ko)

The glossary encoder uses the quantized ONNX model and tokenizer from the same multilingual E5 release. [Model and files](https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622f53c4eeff9890bdc4f31cfecc418b3/onnx)

To rebuild, install NumPy, SciPy, PyArrow, ONNX Runtime and tokenizers. Provide the Korean `cc.ko.300.vec.gz` text model and MeCab-Ko-Dic seed files in this order, plus the dictionary ZIP, the Wikipedia shards and, for the WS-353 check, the benchmark CSV.

```sh
python3 apps/server/word-data/build.py cc.ko.300.vec.gz \
  NNG.csv Foreign.csv NNP.csv Group.csv Place.csv Wikipedia.csv Person.csv \
  --dictionary krdict.zip --corpus wiki/*.parquet \
  --gloss-model model_qint8_avx512_vnni.onnx --gloss-tokenizer tokenizer.json \
  --benchmark ws353.csv
```

## Offline dictionary and directional evidence

`sources.py` and `evidence.py` hold the build-only evidence for an entered hint and a proposed secret. They read prepared inputs from a local directory, never the network, and write outside the web and runtime packages. `source-versions.json` records every input's size, SHA-256, edition, attribution and terms. NamuWiki is not an input.

```sh
python3 apps/server/word-data/sources.py import --inputs <prepared dir> --out <index dir>
python3 apps/server/word-data/evidence.py lookup --index <index dir>/index.sqlite --inputs <prepared dir> 프랑스 파리
python3 apps/server/word-data/evidence.py check --index <index dir>/index.sqlite --inputs <prepared dir>
```

The prepared dir is `research/hidden-word/data` at `60f0f56f`. The import rejects a missing or changed input before reading it. It writes `index.partial.sqlite` stage by stage (vocab, senses, relations, wiki), marks each finished stage with its data in one transaction, resumes after an interruption and renames the file when complete. Rows go in a fixed order, so IDs and the content digest repeat: a clean run and an interrupted-then-resumed run both gave `522c2e1c…63f2c8`, in about 22 s.

Coverage on the pinned 165,038-word vocabulary, measured:

| source | words with a meaning | share |
| --- | ---: | ---: |
| Korean Basic Dictionary | 25,658 | 15.6% |
| Standard Korean Dictionary | 81,013 | 49.1% |
| 우리말샘 | 88,435 | 53.6% |
| Korean Wiktionary | 20,619 | 12.5% |
| union | 88,800 | 53.8% |

The union holds 270,455 distinct word and gloss pairs, 260,372 typed 우리말샘 relations and 3,615,710 directed Wikipedia word links. These equal the research counts (88,800, 270,455, 260,372), because the prepared lexicon is already limited to this vocabulary. Counts straight from the raw dumps are larger: the raw 우리말샘 XML (2026-06-02) and the Standard Dictionary (spellcheck-ko commit 3bac2835) hold many entries outside the noun list, and the Basic Dictionary release is dated 2026-11-19, a different edition from either.

Directions stay separate. For 프랑스 → 파리 the denominator is the 92,863 sentences of 프랑스 and for 파리 → 프랑스 the 19,944 of 파리, with 3,641 shared sentences, so the two conditional shares are 3.9% and 18.3%. 파리 has both a city sense and insect senses. A dictionary edge `word → target` and a Wikipedia link `word → target` are stored one way; the reverse is a different row. `evidence.py check` runs a small asymmetric fixture and the pinned numbers.

Terms: raw dumps are not committed. Redistributed derived tables carry the attributions in `source-versions.json` under CC BY-SA.

## Answer catalogue

`python3 apps/server/word-data/validate-answers.py [--list-problems]` checks the catalogue and exits 1 on an error. It counts normalized forms once (Unicode NFC, spaces removed, homonyms as one string), keeps the first 500 equal to the shipped answers, requires every answer in the 165,038-word noun vocabulary (the row a typed hint of that exact word reaches), and requires every added answer to have a row in `reviewed-clues.tsv` with an opening and a decisive column of at least one supported noun each and three in all. Clue words that repeat the answer or fall outside the vocabulary are listed as bot-clue candidates; the check lists none now. `reviewed-clues.tsv` only raises a word's relevance as a presenter hint and never a score. A rank-only or hint-only word is not an answer.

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

## Building the 2,012-answer edition in partitions

The assembler checks the three study-table digests against directional-model.json, each added row's vocabulary width, float32 type and finite values, and all 13 partition checksum manifests. It writes cloze-cache.manifest.json with the answer and base-table digests, model revision, graph and study pins, partition-manifest digests and assembled-file digests. The scoring build checks that provenance and the cache shape before using it.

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
