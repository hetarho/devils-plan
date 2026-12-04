# Hidden Word association data

The answer pool in `answers.txt` contains 500 original envelope words. The builder reads the full Korean fastText vocabulary and keeps the 165,038 supported common and proper nouns listed by MeCab-Ko-Dic. When a noun lacks a vector and appears as a marked constituent of compounds with vectors, the builder averages those compound vectors. The constituent `차렵` uses the vector for `차렵이불`.

`association.json.gz` stores the vocabulary and each answer's closest hints in rank order. The builder converts ranks into half-point percentages and stores each score as a byte from 0 to 200 in `scores.bin`. The server reads each hint's row on demand and reuses a fixed set of buffers.

## How clues are scored

The broadcast describes meaning overlap, co-occurrence and relationships. Its exact model and coefficients are unverified. This implementation estimates them from published clues. [Broadcast scoring evidence](../../../spec/reports/261203-hidword.md)

The direct score combines Korean fastText, dictionary senses, lexical relations, compound heads and sentence co-occurrence. The contextual model also measures shared Wikipedia articles. Each article gives a smaller vote as its number of distinct nouns grows. For each answer, the builder follows up to eight informative nouns in its dictionary definitions into the article index and averages the two strongest links to the clue. This recovers connections such as 나무 → 식물 → 삼투압. An unglossed hint can use that path when the answer and hint also share article evidence.

A clue can start guessing through its direct association, close dictionary meaning, or a calibrated combination of contextual evidence. Multilingual E5 compares Korean definitions by sense. This helps 대화 and 수다, whose definitions are close even though their standalone vectors are far apart. For ordinary hints the builder fits a separate percentage scale. The closest ordinary clues retain scores through 94.5%, and an exact answer scores 100%.

## Broadcast calibration

The builder fits coefficients with all clues for one answer held out at a time. Candidate families included article and dictionary graph overlap, latent topic vectors, standalone E5 embeddings, definition embeddings, regularized linear models and decision-tree ensembles. Model selection used the same small broadcast sample. A separate evaluation on more episodes would be needed to estimate performance on new material.

The 55 transcribed clues contain 21 scores of at least 95%. All 21 are scoreable. Among the other 34 clues, 딱딱함 is outside the supported noun vocabulary. The remaining 33 have a broadcast mean of 73.36%. Three of the 16 reference answers are in the envelope pool. Other reference answers, including 나무, are evaluated by the same builder. [Episode 11 captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E11.en.html) · [Korean practice examples](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/5일차)

| Validation on 16 answer groups | High clues reaching 95% | Premature transitions | Mean of other clues | Mean absolute error on other clues |
| --- | ---: | ---: | ---: | ---: |
| Broadcast | 21/21 | 0/33 | 73.36% | — |
| Previous model, held-out answers | 11/21 | 3/33 | 78.17% | 9.83 pp |
| New model, held-out answers | 21/21 | 11/33 | 73.38% | 8.74 pp |
| New model, nested selection on held-out answers | 19/21 | 11/33 | 71.88% | 9.91 pp |
| New model, fitted to all observations | 21/21 | 11/33 | 73.35% | 8.32 pp |

In the nested check each outer answer was excluded from coefficient fitting and from selecting the transition cost, margin and ordinary-score regularization. The inner folds compared 12 settings by high-clue recovery, then average score deviation and per-clue error.

The previous shipped fit recovered 12 of the 21 high clues. The new fit gives 나무–삼투압 47.5% (broadcast 48.5%), 대기–열 95% (95.5%), 대화–수다 95% (99.5%), and 우비–소설 5% (5%). 나무–물 and 손님–식당 are examples that start guessing early. The game checks give 두부–순두부 97.5% and 두부–소면 93.5%.

- Korean vectors are from fastText's CC and Wikipedia model. The derived association data is provided under CC BY-SA 3.0. [Model and authors](https://fasttext.cc/docs/en/crawl-vectors.html) · [License](https://creativecommons.org/licenses/by-sa/3.0/)
- Noun entries are from the MeCab-Ko-Dic seed dictionaries listed below at `df15a487444d88565ea18f8250330276497cc9b9`. [Dictionary](https://github.com/erip/mecab-ko-dic/tree/df15a487444d88565ea18f8250330276497cc9b9/seed) · [License](LICENSE-MeCab-Ko-Dic)
- Glosses and lexical relationships are from the National Institute of Korean Language's Korean Basic Dictionary JSON release dated 2026-11-19. [Dictionary export](https://krdict.korean.go.kr/download/downloadPopup)
- The co-occurrence corpus uses all three `20231101.ko` parquet shards of the Korean Wikipedia snapshot. [Korean corpus](https://huggingface.co/datasets/wikimedia/wikipedia/tree/main/20231101.ko)

The glossary encoder uses the quantized ONNX model and tokenizer from the same multilingual E5 release. [Model and files](https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622f53c4eeff9890bdc4f31cfecc418b3/onnx)

To rebuild, install NumPy, SciPy, PyArrow, ONNX Runtime and tokenizers. Provide the Korean `cc.ko.300.vec.gz` text model and MeCab-Ko-Dic seed files in this order, plus the dictionary ZIP and Wikipedia shards.

```sh
python3 games/matches/word-data/build.py cc.ko.300.vec.gz \
  NNG.csv Foreign.csv NNP.csv Group.csv Place.csv Wikipedia.csv Person.csv \
  --dictionary krdict.zip --corpus wiki/*.parquet \
  --gloss-model model_qint8_avx512_vnni.onnx --gloss-tokenizer tokenizer.json
```
