# Hidden Word association data

The answer pool in `answers.txt` contains 500 original envelope words. The builder reads the full Korean fastText vocabulary and keeps the 165,038 supported common and proper nouns listed by MeCab-Ko-Dic. When a noun lacks a vector and appears as a marked constituent of compounds with vectors, the builder averages those compound vectors. The constituent `차렵` uses the vector for `차렵이불`.

`association.json.gz` stores the vocabulary and each answer's closest hints in rank order. The builder converts ranks into half-point percentages and stores each score as a byte from 0 to 200 in `scores.bin`. The current scale anchors rank 53 at 95%. The server reads each hint's row on demand and reuses a fixed set of buffers.

The broadcast describes meaning overlap, co-occurrence, and relationships as its three scoring factors. The model name and combination formula remain unverified. [Broadcast scoring evidence](../../../spec/reports/261203-hidden-word.md)

The meaning signal compares dictionary glosses by sense and discounts senses that align less closely with their headword's fastText vector. Context combines fastText cosine similarity with sentence co-occurrence in Korean Wikipedia. Relationships come from dictionary relations, definitional uses and compound heads. If the best unadjusted gloss match depends on a less typical sense, the fitter can penalize the gap between the unadjusted and adjusted meaning scores. Observed co-occurrence and direct relationships reduce that penalty.

The fitter uses the observed pairs in `broadcast-scores.tsv` and the game's existing score bounds. It fits the three weights, the sense penalty, and the rank scale. It evaluates each answer using coefficients fitted on the other answers. The broadcast example 딱딱함 is outside the supported hint vocabulary, leaving 54 usable pairs. [Episode 11 captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E11.en.html) · [Korean practice examples](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/5일차)

The comparison included stronger co-occurrence, sense averaging, ranking against common vocabulary, blending in an absolute score, and E5 embeddings of dictionary glosses. The selected configuration combines stronger co-occurrence with the sense penalty. It fits 5% meaning, 60% context, 35% relationship and a 0.45 penalty coefficient. Its scale gives 90% at rank 600, 77% at rank 5,000 and 8% at rank 40,000.

| Scoring | Held-out mean absolute error | Matching 95% decisions | Held-out error on the 3 scores below 15% |
| --- | ---: | ---: | ---: |
| fastText | 20.58 pp | 36/54 | 21.00 pp |
| Previous combined score | 10.32 pp | 41/54 | 30.17 pp |
| Selected configuration | 7.64 pp | 41/54 | 3.17 pp |

The selected fit gives 우비–소설 5.0%, matching its broadcast score. It gives 나무–삼투압 3.0% against 48.5% in the broadcast. [Episode 11 captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E11.en.html) · [Korean practice examples](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/5일차)

- Korean vectors are from fastText's CC and Wikipedia model. The derived association data is provided under CC BY-SA 3.0. [Model and authors](https://fasttext.cc/docs/en/crawl-vectors.html) · [License](https://creativecommons.org/licenses/by-sa/3.0/)
- Noun entries are from the MeCab-Ko-Dic seed dictionaries listed below at `df15a487444d88565ea18f8250330276497cc9b9`. [Dictionary](https://github.com/erip/mecab-ko-dic/tree/df15a487444d88565ea18f8250330276497cc9b9/seed) · [License](LICENSE-MeCab-Ko-Dic)
- Glosses and lexical relationships are from the National Institute of Korean Language's Korean Basic Dictionary JSON release dated 2026-11-19. [Dictionary export](https://krdict.korean.go.kr/download/downloadPopup)
- The co-occurrence corpus uses all three `20231101.ko` parquet shards of the Korean Wikipedia snapshot. [Korean corpus](https://huggingface.co/datasets/wikimedia/wikipedia/tree/main/20231101.ko)

To rebuild, install NumPy and PyArrow. Provide the Korean `cc.ko.300.vec.gz` text model and MeCab-Ko-Dic seed files in this order, plus the dictionary ZIP and Wikipedia shards.

```sh
python3 games/matches/word-data/build.py cc.ko.300.vec.gz \
  NNG.csv Foreign.csv NNP.csv Group.csv Place.csv Wikipedia.csv Person.csv \
  --dictionary krdict.zip --corpus wiki/*.parquet
```
