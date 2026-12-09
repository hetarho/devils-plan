# Hidden Word association data

The answer pool in `answers.txt` contains 500 original envelope words. The builder reads the full Korean fastText vocabulary and keeps the 165,038 supported common and proper nouns listed by MeCab-Ko-Dic. When a noun lacks a vector and appears as a marked constituent of compounds with vectors, the builder averages those compound vectors. The constituent `차렵` uses the vector for `차렵이불`.

`association.json.gz` stores the vocabulary, each answer's closest hints, and a separate ranked shortlist for computer presenters. The builder stores each half-point percentage as a byte from 0 to 200 in `scores.bin`. The server reads each hint's row on demand and reuses a fixed set of buffers.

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
