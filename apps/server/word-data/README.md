# Hidden Word association data

The answer pool in `answers.txt` contains 500 original envelope words. The builder reads the full Korean fastText vocabulary and keeps the 165,038 supported common and proper nouns listed by MeCab-Ko-Dic. When a noun lacks a vector and appears as a marked constituent of compounds with vectors, the builder averages those compound vectors. The constituent `차렵` uses the vector for `차렵이불`.

`association.json.gz` stores the vocabulary, each answer's closest hints, and a separate ranked shortlist for computer presenters. The builder stores each half-point percentage as a byte from 0 to 200 in `scores.bin`. The server reads each hint's row on demand and reuses a fixed set of buffers.

## How clues are scored

The broadcast describes meaning overlap, co-occurrence and relationships. Its exact model and coefficients are unverified. This implementation estimates them from published clues. [Broadcast scoring evidence](https://github.com/hetarho/devils-plan/blob/322e1e15a5110a9b4a480d89871c1310030bf412/spec/reports/261203-hidword.md)

The direct score combines Korean fastText, dictionary senses, lexical relations, compound heads and sentence co-occurrence. The contextual model also measures shared Wikipedia articles. Each article gives a smaller vote as its number of distinct nouns grows. For each answer, the builder follows up to eight informative nouns in its dictionary definitions into the article index and averages the two strongest links to the clue. This recovers connections such as 나무 → 식물 → 삼투압. An unglossed hint can use that path when the answer and hint also share article evidence.

A hint can start guessing through close definitions, direct evidence backed by meaning, or a fitted transition score with corroboration from the dictionary or related articles. If fastText ranks a hint highly while the other signals are weak, the ordinary score is discounted. Ordinary scores are fitted per clue with additional weight on examples below 60%. Near the bottom of the scale, sentence co-occurrence can adjust the score by a few points. Ordinary clues stay at or below 94.5%, and an exact answer scores 100%.

Computer presenters draw from familiar dictionary nouns, envelope words, and transparent compounds in the answer's definition. The shortlist favors concrete characteristics and words associated with the intended dictionary sense. Related envelope words help distinguish meanings such as 북 the instrument and 북 as a direction. Later hints also favor words whose scores narrow the plausible answers given the clues already shown. For answer words with too few familiar decisive clues, [reviewed clues](reviewed-clues.tsv) add familiar openers and direct links that can start guessing. The reviewed rows belong to the game's answer pool and are separate from the broadcast calibration.

## Broadcast calibration

The 55 transcribed clues contain 21 scores of at least 95%. All 21 are scoreable. Among the other 34 clues, 딱딱함 falls outside the noun vocabulary. Three reference answers are in the envelope pool. Other reference answers, including 나무, are evaluated by the same builder. [Episode 11 captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E11.en.html) · [Korean practice examples](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/5일차)

| Validation on 16 answer groups | High clues reaching 95% | Premature transitions | Error below 95% | Error below 60% |
| --- | ---: | ---: | ---: | ---: |
| Previous model, held-out answers | 20/21 | 11/33 | 8.74 pp | 2.60 pp |
| Balanced model, held-out answers | 16/21 | 3/33 | 7.26 pp | 1.90 pp |
| Balanced model, fitted to all observations | 17/21 | 3/33 | 6.64 pp | 1.40 pp |

The table compares runs on the same source data. The previous published run reached 21/21 high clues. Both error columns measure mean absolute error, and the below-60% column has five observations. Coefficients were fitted with whole answer groups held out, and candidate settings were compared on this small set. The figures measure this sample and still show a trade-off in high-clue recall.

The final fit gives 나무–삼투압 47.5% (broadcast 48.5%), 나무–물 81.5% (78.5%), and 우비–소설 3.5% (5%). Scripted game checks cover rare player hints, the 95% transition, familiar bot hints, and the closest-word reveal.

- Korean vectors are from fastText's CC and Wikipedia model. The derived association data is provided under CC BY-SA 3.0. [Model and authors](https://fasttext.cc/docs/en/crawl-vectors.html) · [License](https://creativecommons.org/licenses/by-sa/3.0/)
- Noun entries are from the MeCab-Ko-Dic seed dictionaries listed below at `df15a487444d88565ea18f8250330276497cc9b9`. [Dictionary](https://github.com/erip/mecab-ko-dic/tree/df15a487444d88565ea18f8250330276497cc9b9/seed) · [License](LICENSE-MeCab-Ko-Dic)
- Glosses and lexical relationships are from the National Institute of Korean Language's Korean Basic Dictionary JSON release dated 2026-11-19. [Dictionary export](https://krdict.korean.go.kr/download/downloadPopup)
- The co-occurrence corpus uses all three `20231101.ko` parquet shards of the Korean Wikipedia snapshot. [Korean corpus](https://huggingface.co/datasets/wikimedia/wikipedia/tree/main/20231101.ko)

The glossary encoder uses the quantized ONNX model and tokenizer from the same multilingual E5 release. [Model and files](https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622f53c4eeff9890bdc4f31cfecc418b3/onnx)

To rebuild, install NumPy, SciPy, PyArrow, ONNX Runtime and tokenizers. Provide the Korean `cc.ko.300.vec.gz` text model and MeCab-Ko-Dic seed files in this order, plus the dictionary ZIP and Wikipedia shards.

```sh
python3 apps/server/word-data/build.py cc.ko.300.vec.gz \
  NNG.csv Foreign.csv NNP.csv Group.csv Place.csv Wikipedia.csv Person.csv \
  --dictionary krdict.zip --corpus wiki/*.parquet \
  --gloss-model model_qint8_avx512_vnni.onnx --gloss-tokenizer tokenizer.json
```
