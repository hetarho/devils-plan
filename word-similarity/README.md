# word-similarity

This library scores how strongly one Korean word brings another to mind. It works offline: it reads dictionaries, Wikipedia text and word vectors from files, and computes a score for any pair of nouns in its vocabulary.

## What a score means

A score belongs to an ordered pair: a **hint** (the word given) and a **target** (the word it should evoke). It is a percentage in half-point steps, and a higher score means a closer association.

- **Direction counts.** In the tables built with the shipped profile, 산타 → 크리스마스 scores 93.5% and 크리스마스 → 산타 91.0%.
- **It is a position on a scale, not a probability.** 90% does not mean that 90% of people would think of the target. The scale was fitted to scores published for a broadcast word game, and then spread so that close words can be told apart at the top.
- **Every pair takes the same path.** There is no list of exceptions, no bonus for a category and no correction for a single word.
- **The library does not treat a word and itself as special.** A caller that wants 100% for the exact word sets it.

## How a score is made

```text
nouns, vectors, dictionary, Wikipedia text ─→ nine meaning signals ─→ base similarity ─┐
                                                                                       ├─→ similarity ─→ curve ─→ score
sentence lists, link graphs, masked-word table ─→ five directional channels ───────────┘
```

1. **Nine meaning signals** compare the two words. The first five give one value per word. The last four are read for each dictionary sense of the target, and the closest sense counts, so a homonym is not averaged.

   | signal | what it reads |
   | --- | --- |
   | fastText | cosine of the two word vectors |
   | co-occurrence | how much more often the words share a Wikipedia sentence than chance |
   | shared articles | the same for articles; a long article counts less |
   | indirect concept | articles shared through the nouns of the target's definition (나무 → 식물 → 삼투압) |
   | compound head | one word is the last part of the other, a compound |
   | gloss | similarity of the two dictionary definitions, from a sentence encoder |
   | definition | similarity of the words used in the two definitions |
   | relation | a dictionary link such as synonym or broader term |
   | anchor | one definition names the other word |

2. **Five directional channels** read the hint as the cue and the target as the response, so the two directions differ.

   | channel | what it reads |
   | --- | --- |
   | `in-cond0.5k5` | the share of the hint's sentences that also hold the target, raised for a rare target and lowered for few sentences |
   | `in-walk2` | two steps along dictionary links from the hint to the target |
   | `in-wikilinks` | the share of the hint's Wikipedia links that point at the target |
   | `in-linkwalk` | two steps along Wikipedia links |
   | `cloze-0.5` | how well the language model KLUE RoBERTa fills the target into "[hint]라는 단어에서 연상되는 단어는 ▢이다.", less half of what it gives without the hint |

3. Each signal and channel goes through a table that turns its raw value into 0 to 1 by how rare that value is. The **similarity** is the weighted sum. No weight is negative, so more evidence never lowers a score.
4. One non-decreasing **curve** turns the similarity into a half-point score.

## Optional association channels

Three more channels read how specifically a hint selects a target. **The shipped profile names none of them**, so it scores as before. A profile under trial adds weights and tables for them.

| channel | what it reads |
| --- | --- |
| `in-direct` | the share of the hint's links that reach the target |
| `in-role` | the same over links through a role: what a thing is made of, holds or is used with |
| `in-bridge` | the best path through one middle word: (share of the hint's links that reach it) × (share of its links that reach the target), as far as another source bears out the hint and target |

- **Links.** A definition that names another word links the two, and either can be the hint. So does a dictionary relation, with the strength its kind has in the meaning signals. An edge of the three dictionary graphs runs from hint to target only. Several sources for one link count once, at the strongest. A word does not link to itself.
- **Alternatives.** A share divides by all of the hint's links (by 1 if they total less), so a broad word, or one with many senses, gives little to each. A link of any sense of the target counts in full. The two directions of a pair differ.
- **Roles.** Grammar finds them in definitions (`X로 만든`, `X을 원료로`, `X을 넣어`, `X을 쓰는` and similar). The library holds no list of words or categories.
- **Support for a path.** The hint's Wikipedia article links to the target, which is full support. Otherwise the masked-word template gives the target more with the hint than with the neutral cue 어떤: for a ratio r above 1 the path counts 1 − 1/r. With neither, a path adds nothing, however strong its two links are. The middle word is never the hint or the target.
- **No evidence is 0.** A table of these channels must start at 0 or above and be above 0 from its second value, so that 0 adds nothing. No weight may be negative.

Ask for the rows by giving `Channels` a lexicon. Without one, a profile that names these channels cannot score.

```py
from word_similarity.associations import Lexicon

lexicon = Lexicon(sources.words, sources.definitions, sources.signals.relations)
sources.channels = Channels("prepared", len(sources.words), ClozeSource("cloze"), lexicon=lexicon)
rows = sources.channels.rows(target, sources.signals.indices[target])  # every channel on its own, per hint
```

Cost, measured with made-up inputs of the reference size (165,038 words, 25,658 defined, 3.8 million links), because the real files are not at hand: the links are built once in about 4 s and keep 32 MB, with about 0.25 GB more at the peak of the build. The three rows of one target take about 1 to 3 ms (median of 100 targets) and 3 to 6 MB while they are computed. The five most linked targets took up to 25 ms and 35 MB.

## Use it

This example runs as it stands, on a made-up language of 384 words that ships with the library. One of the checks runs it and compares what it prints.

```python
import tempfile

import numpy as np

from word_similarity import PROFILE, Scorer, export_table, load_profile
from word_similarity.fixture import made_up_sources

with tempfile.TemporaryDirectory() as folder:
    scorer = Scorer(load_profile(PROFILE), made_up_sources(folder))

    # One pair, (hint, target), and the same two words the other way round.
    print(scorer.score("가끠", "갸끠"), scorer.score("갸끠", "가끠"))

    # One target against every hint. Scores are half-point bytes, so half of one is the percentage.
    column = scorer.column("가끠")
    for row in np.argsort(-column.similarity, kind="stable")[:4]:
        print(scorer.sources.words[row], column.scores[row] / 2)

    # A table for a list of targets: scores.npy, and table.json with the names of its rows and columns.
    export_table(scorer, ["가끠", "갸끠"], f"{folder}/table")
    print(np.load(f"{folder}/table/scores.npy").shape)

    # Other coefficients over the same sources.
    profile = load_profile(PROFILE)
    profile["broadcast_fraction"] = 1
    print(Scorer(profile, scorer.sources).score("가끠", "갸끠"))
```

It prints:

```text
70.0 84.0
겨너 97.5
교놰 97.5
걔내 97.5
개끼 97.0
(384, 2)
66.0
```

- `load_profile(path)` reads a profile and refuses a malformed one with a `ValueError` that names the broken rule.
- `scorer.score(hint, target)` computes the target's whole column and keeps the last one, so ask for the pairs of one target together.
- `scorer.column(target)` gives `scores` and `similarity`, one value per word in the order of `scorer.sources.words`. `similarity` is the value before the curve. Use it to rank hints, because many share a score.
- A word outside the vocabulary gives a `LookupError`. So does a target that was not named when the sources were read, and an added hint word as a target.

With real files, only the sources differ:

```py
from word_similarity import Channels, ClozeSource, read_sources, read_vocabulary

vectors, compounds = read_vocabulary("cc.ko.300.vec.gz", noun_files)
sources = read_sources(vectors, compounds, targets, "dictionary.zip", wikipedia_files, "model.onnx", "tokenizer.json")
sources.channels = Channels("prepared", len(sources.words), ClozeSource("cloze"))
```

`targets` lists the words to score as a target, because the sentences of these alone are counted. Any word of the vocabulary can be a hint. `prepared` is the folder with the sentence lists and link graphs. They number the words, so the vocabulary has to be the one they were made for. `cloze` is the folder with the masked-word table. For a target that it lacks, `ClozeSource` can run the language model: pass it the model folder and `sources.words`.

`Channels` keeps the sentence lists twice: the sentences of each word, and the words of each sentence. The second list lets a target read its own sentences only, instead of the whole text. At the size of the reference vocabulary (165,038 words and 79 million entries) it is built in a few seconds and both lists together take 0.7 GB, measured with made-up lists of that size.

## Add hint words

A vocabulary can grow by words that are scored as hints only, and no existing score moves. The words come in two parts, in this order:

- The **reference words** are the vocabulary that the sources and the profile were made for: 165,038 nouns for the shipped profile. They can be hints and targets.
- The **added hint words** follow them. Each gets a score for every target through the same signals, channels, weights and curve. Asking for one as a target gives a `LookupError`.

One number, `reference`, says how many words from the first are reference words. Leave it out and all of them are. Give the same number to `read_sources`, `Channels` and, if it runs the language model, `ClozeSource`. A `Scorer` refuses sources whose parts were given different numbers.

```py
from word_similarity.vocabulary import read_vectors

vectors, compounds = read_vocabulary("cc.ko.300.vec.gz", noun_files)  # the reference words only
reference = len(vectors)                                              # 165,038
found = read_vectors("cc.ko.300.vec.gz", set(added_words) - vectors.keys())
vectors |= {word: found[word] for word in added_words if word in found}
compounds |= {"버스기사": {"버스", "기사"}}                             # for added words only

sources = read_sources(vectors, compounds, targets, "dictionary.zip", wikipedia_files, "model.onnx", "tokenizer.json",
                       reference=reference)
sources.channels = Channels("prepared-added", len(vectors), ClozeSource("cloze-added"), reference=reference)
```

Do not add the words to the noun files: a reference noun without a vector takes the mean of the compounds that hold it, and a new compound would change that mean.

**What stays as it was.** Everything that is counted or shared out reads the reference words alone:

| what | how it is kept |
| --- | --- |
| which word a token stands for | the reference words are looked up among themselves first. If 사과나 is added, the token 사과나 still counts for 사과, and for 사과나 too |
| number of sentences, in the co-occurrence signal and in `in-cond0.5k5` | only sentences that hold a reference word. An added word has its own count of them |
| length of an article, which lowers its weight | its number of reference words. The number of articles counts every article |
| concepts between two words (indirect concept) | reference words only, and how rare one is uses the reference size |
| definition vectors | the mean over the reference words that the definition names |
| links of a word (`in-walk2`, `in-wikilinks`, `in-linkwalk`, the association channels) | only links to reference words exist. An added word has links out, is never a step on the way, and takes no share from a reference word |
| senses of other words that pick the intended sense | reference words only |

The last digits stay too. BLAS rounds a row of a matrix product by its place, and the sentence encoder and the language model move a text a little with the others in its batch. So the reference rows are multiplied, and the reference texts encoded, apart from the added ones.

**Evidence made elsewhere** has to keep the same rules, because the library cannot see that it does not. This concerns the `corpus` counts given to `AssociationSignals`, the article table given to `ArticleAssociations`, the gloss vectors, and these prepared files:

- `prepared` holds the sentence lists of all words, the added ones numbered from `reference` on. The lists of the reference words are the old ones. An added word lists the old numbers of the sentences it is in. A sentence without a reference word has no number and is left out.
- Each graph has a row for every word. Its columns are the reference words, or all words: the columns of added words are not read.
- `cloze` has a column for every word, the added ones last.

Fit a new profile, or rank hints by counts of your own, on sources without added words. `fitting.py` reads every row it is given.

`fixture.made_up_sources_with_added(folder)` gives the made-up language with and without 25 added words. The checks compare the two: every similarity, score, signal and channel value among the 384 reference words is the same, to the last bit.

## The profile

All coefficients are in one data file, `profile.json`. To try other coefficients, copy it, change the copy and pass its path to `load_profile`. No code has to change.

| field | meaning |
| --- | --- |
| `base_signal_names`, `base_weights`, `base_tables` | the nine signals in order, one weight each, and one table each: the raw value at each of 51 steps from 0 to 1 |
| `channel_weights`, `channel_tables` | the same for the five channels and any of the association channels, by name |
| `knots`, `steps` | the fitted curve: the similarity at each knot, and the rise in percentage points to the next one |
| `display_boundaries`, `display_levels` | the display scale: the similarity where each half-point level starts. It has one level more than boundaries |
| `broadcast_fraction` | the share of the fitted curve in the final score (0.25); the display scale gives the rest |
| `curve`, `frequency_gain` | the form of the curve. Only `interpolated-display` and 0 are supported |
| `inputs` | SHA-256 digests of the prepared graphs and the masked-word table the profile was made for, and of the score table it was checked against |
| `name`, `estimation`, `high_weight`, `source_model` | notes on where the profile came from; the code does not read them |

All weights together must total 1, no weight or step may be negative, and boundaries and levels must not fall. A profile that breaks a rule is refused.

## Compare two profiles

`evaluate.py` measures scores against human judgements, so a change of coefficients can be checked before it is used. It reads three kinds of files, each a TSV or CSV with a header:

| kind | columns | a row says | figures |
| --- | --- | --- | --- |
| `ratings` | `word1`, `word2`, `rating` | how related people found two words, on any scale | Spearman's rank correlation; the score is the mean of the directions that can be read |
| `choices` | `target`, `closer`, `farther` | people found the hint `closer` nearer to the target than the hint `farther` | agreement, its 95% interval, flipped choices and ties |
| `choices` | `hint`, `closer`, `farther` | given the hint, people chose the target `closer` before the target `farther` | the same |
| `percentages` | `hint`, `target`, `percent` | the percentage that the pair should score | mean absolute error in points |

In the agreement a tie counts half. The interval comes from a bootstrap that draws whole cues (the word in the first column), because the choices of one cue depend on each other. With few cues it is a rough guide.

Take two scorers over the same sources, or two tables that `export_table` wrote. This example moves the weight of the masked-word channel to the word vectors:

```python
import tempfile
from pathlib import Path

from word_similarity import PROFILE, Scorer, evaluate, load_profile
from word_similarity.fixture import made_up_sources

with tempfile.TemporaryDirectory() as folder:
    sources = made_up_sources(folder)
    shipped, changed = load_profile(PROFILE), load_profile(PROFILE)
    changed["base_weights"][0] += changed["channel_weights"]["cloze-0.5"]
    changed["channel_weights"]["cloze-0.5"] = 0

    # Made-up judgements. 없는말 is not a word of this language, so the last choice cannot be read.
    path = Path(folder, "choices.tsv")
    path.write_text("""target\tcloser\tfarther
가끠\t괴끼\t구내
가끠\t걔내\t그내
개끠\t괘끠\t걔내
개끠\t가끠\t갸나
갸끠\t가끠\t고내
갸끠\t괘끠\t교나
걔끠\t교나\t갸나
개끠\t가끠\t없는말
""", encoding="utf-8")
    found = evaluate.report({"shipped": Scorer(shipped, sources), "changed": Scorer(changed, sources)},
                            {"my choices": evaluate.read_judgements("choices", path)})["my choices"]
    print(f"{found['size']} choices, {found['compared']} compared")
    for name, figures in found["tables"].items():
        print(name, figures)
```

It prints:

```text
8 choices, 7 compared
shipped {'cues': 4, 'flipped': 1, 'ties': 0, 'agreement': 0.8571428571428571, 'interval95': [0.625, 1.0]}
changed {'cues': 4, 'flipped': 2, 'ties': 1, 'agreement': 0.6428571428571429, 'interval95': [0.5, 0.8333333333333334]}
```

The same from the command line, for tables:

```sh
python3 -m word_similarity.evaluate --table old=<folder> --table new=<folder> --choices choices.tsv --ratings ratings.csv
```

- The figures of a set use only the judgements that every table can read, so that they can be compared. The report states the set's `size`, how many judgements each table could read (`readable`) and how many were `compared`. A set with nothing to compare gets no figures.
- Judge a profile on judgements that it was not tuned on.
- The library ships no judgements. Check the terms of a published set, such as a translation of WordSim-353, before you copy it anywhere.

## What is in the folder

| file | role |
| --- | --- |
| `profile.json` | the coefficients |
| `source-versions.json` | size, digest, edition and terms of every source file |
| `word_similarity/vocabulary.py` | reads the nouns and their vectors |
| `word_similarity/signals.py`, `articles.py`, `glosses.py` | compute the meaning signals |
| `word_similarity/closest_sense.py` | collects the nine signals of a target and combines them |
| `word_similarity/directional.py` | the five directional channels: the sentence index, the link graphs and the masked-word rows |
| `word_similarity/associations.py` | the optional association channels: direct links, role links and supported paths |
| `word_similarity/profile.py` | reads a profile and refuses a malformed one |
| `word_similarity/scorer.py` | scores a pair, a column or a table; applies the curve; reads a table back |
| `word_similarity/evaluate.py` | measures scores against human judgements |
| `word_similarity/fitting.py` | derives signal tables, signal weights and a curve from pairs with known percentages |
| `word_similarity/sources.py`, `evidence.py` | a searchable index of the dictionaries and links, to see why two words are close |
| `word_similarity/fixture.py` | a made-up language of 384 words that needs no download, and 25 hint words to add to it |
| `tests/` | the checks |
| `pilot/` | a small experiment that you can repeat: a fine-tuned model trained on pairs labelled by two language models. The library does not use it (see its README) |

## Install and check

Python 3.11 or later.

```sh
cd word-similarity
python3 -m pip install -r requirements.txt   # NumPy and SciPy
python3 -m unittest                          # a few seconds, no download
```

`requirements-build.txt` adds what reading the real source files needs. One of the checks fails when a file of the library names a main folder of the repository around it, climbs out of this folder with a relative path, or imports a module that is not declared. It reads every file that is text, whatever its name ends with, so a `.sh` or `.yml` file counts too, and it skips binary files, hidden folders and virtual environments. Another fails if the library or its checks import the pilot.

## Source files

**Real scores cannot be computed from a fresh copy yet.** The first five sources below can be downloaded from their links. The prepared files cannot: `source-versions.json` names the commit that held them, but neither this repository nor its remote has that commit, and no code here creates the files. The masked-word table that the profile was made with is not in the repository either. What works without them: the checks, the made-up language, and comparing tables that were already exported.

Nothing is downloaded by the code, and no source file is in this folder. NamuWiki is not used. `source-versions.json` records the edition, digest and terms of the prepared files.

- **Nouns:** the MeCab-Ko-Dic seed files at commit `df15a487444d88565ea18f8250330276497cc9b9`. [Files](https://github.com/erip/mecab-ko-dic/tree/df15a487444d88565ea18f8250330276497cc9b9/seed)
- **Vectors:** fastText's Korean CC and Wikipedia model, `cc.ko.300.vec.gz`, CC BY-SA 3.0. [Model and authors](https://fasttext.cc/docs/en/crawl-vectors.html) A noun without a vector takes the mean vector of the compounds that contain it.
- **Definitions and relations:** the Korean Basic Dictionary of the National Institute of Korean Language, JSON release of 2026-11-19. [Export](https://krdict.korean.go.kr/download/downloadPopup)
- **Text:** the three `20231101.ko` files of the Korean Wikipedia snapshot. [Files](https://huggingface.co/datasets/wikimedia/wikipedia/tree/main/20231101.ko)
- **Sentence encoder:** the quantized ONNX model and tokenizer of multilingual E5 small. [Files](https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622f53c4eeff9890bdc4f31cfecc418b3/onnx)
- **Prepared files:** sentence lists (`evidence-0.sqlite` to `evidence-3.sqlite`) and `graphs/*.npz`, all in the order of one reference vocabulary of 165,038 nouns. Their digests are in `source-versions.json` and, for the graphs, in `profile.json` under `inputs`.
- **Masked-word table:** one row of KLUE RoBERTa values per target. `ClozeSource` can compute a row from the model.

## Look up the evidence for a pair

`sources.py` joins the Korean Basic Dictionary, the Standard Korean Dictionary, 우리말샘 and Korean Wiktionary with the Wikipedia links in one SQLite file. `evidence.py` reads it. Both work only on local files, and both need the prepared files, so see the note above.

```sh
python3 -m word_similarity.sources import --inputs <prepared dir> --vocabulary <vocabulary.json.gz> --out <index dir>
python3 -m word_similarity.evidence lookup --index <index dir>/index.sqlite --inputs <prepared dir> 프랑스 파리
python3 -m word_similarity.evidence check --index <index dir>/index.sqlite --inputs <prepared dir>
```

The vocabulary is gzipped JSON whose `words` list gives the reference nouns in order. The import refuses a missing or changed file before it reads anything. It works in stages (vocab, senses, relations, wiki), continues after an interruption, and gives the same IDs and content digest every time: a clean run and a resumed run both gave `522c2e1c…63f2c8`, in about 22 s.

Coverage of the 165,038 reference words, as measured:

| source | words with a meaning | share |
| --- | ---: | ---: |
| Korean Basic Dictionary | 25,658 | 15.6% |
| Standard Korean Dictionary | 81,013 | 49.1% |
| 우리말샘 | 88,435 | 53.6% |
| Korean Wiktionary | 20,619 | 12.5% |
| any of them | 88,800 | 53.8% |

Together they hold 270,455 distinct word and gloss pairs, 260,372 typed 우리말샘 relations and 3,615,710 directed Wikipedia links. The raw dictionaries are larger, because the prepared files keep only the reference words.

Each direction is stored on its own. 프랑스 and 파리 share 3,641 sentences. That is 3.9% of the 92,863 sentences of 프랑스 and 18.3% of the 19,944 of 파리. 파리 has both a city sense and insect senses.

Raw dumps are not in the repository. Tables derived from these sources must carry the attributions in `source-versions.json` under CC BY-SA.

## Move this folder to its own repository

The folder uses nothing around it, so moving takes three steps.

1. Copy the folder. To keep its history, split it into a branch and clone that branch. The split reads the whole history of the repository, so it can take minutes. The earlier history stays in this repository as it was; the new repository gets a copy of it as far as it touched this folder.

   ```sh
   git subtree split --prefix=word-similarity -b word-similarity-only
   git clone --single-branch -b word-similarity-only <this repository> <new folder>
   git branch -D word-similarity-only
   ```

2. Run `python3 -m unittest` in the new folder.
3. In each program that uses the library, put the new folder on Python's path, for example with `PYTHONPATH`. There is no package to install. A program that checks its own table against known digests should repeat that check.
