# Hidden Word association data

The server uses `association.json.gz` to score 165,038 supported hints for 95 original envelope words. The builder reads the full Korean model vocabulary, keeps words listed as common or proper nouns in MeCab-Ko-Dic, and sorts each hidden word's neighbors by cosine similarity. When a noun lacks a vector and appears as a marked constituent of compounds with vectors, the builder averages those compound vectors. The constituent `차렵` uses the vector for `차렵이불`. The file stores a rank-based value from `build.py` and the neighbor order. `hidden-word.mjs` turns each rank into the percentage it displays: half-point steps in which about the 40 closest nouns reach 95, a few hundred related nouns sit near 80 and unrelated nouns near 0, like the sample values in the broadcast's practice turn. The broadcast's language model is unspecified.

- Korean vectors are from fastText's CC and Wikipedia model. The derived association data is provided under CC BY-SA 3.0. [Model and authors](https://fasttext.cc/docs/en/crawl-vectors.html) · [License](https://creativecommons.org/licenses/by-sa/3.0/)
- Noun entries are from the MeCab-Ko-Dic seed dictionaries listed below at `df15a487444d88565ea18f8250330276497cc9b9`. [Dictionary](https://github.com/erip/mecab-ko-dic/tree/df15a487444d88565ea18f8250330276497cc9b9/seed) · [License](LICENSE-MeCab-Ko-Dic)

To rebuild, install NumPy and provide the Korean `cc.ko.300.vec.gz` text model and MeCab-Ko-Dic seed files in this order.

```sh
python3 games/matches/word-data/build.py cc.ko.300.vec.gz NNG.csv Foreign.csv NNP.csv Group.csv Place.csv Wikipedia.csv Person.csv
```
