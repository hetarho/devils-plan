# Hidden Word association data

The server uses `association.json.gz` to score hints and find the closest available hint. It contains lookup rows for 95 original envelope words and about 20,000 supported nouns. The builder filters the word vectors through MeCab-Ko-Dic's common-noun entries and sorts each hidden word's neighbors by cosine similarity. The game displays the rank-based percentage from `build.py`. The broadcast's language model and scoring scale are unspecified.

- Korean vectors are from fastText's CC and Wikipedia model. The derived association data is provided under CC BY-SA 3.0. [Model and authors](https://fasttext.cc/docs/en/crawl-vectors.html) · [License](https://creativecommons.org/licenses/by-sa/3.0/)
- Noun entries are from MeCab-Ko-Dic's `seed/NNG.csv` and `seed/Foreign.csv` at `df15a487444d88565ea18f8250330276497cc9b9`. [Dictionary](https://github.com/erip/mecab-ko-dic/tree/df15a487444d88565ea18f8250330276497cc9b9/seed) · [License](LICENSE-MeCab-Ko-Dic)

To rebuild, decompress the Korean `cc.ko.300.vec.gz` text model and provide the two dictionary files.

```sh
python3 games/matches/word-data/build.py cc.ko.300.vec NNG.csv Foreign.csv
```
