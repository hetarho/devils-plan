# The trained-engine pilot

A small experiment that you can repeat. It fine-tunes a Korean language model to score how strongly one word brings another to mind, using scores given by two open-weight language models, and compares the result with people, with a broadcast word game and with the statistics in the library around it. **The library does not use any of this.** Nothing in `word_similarity/` imports the pilot, and one of the library's checks fails if it does.

Run everything from the folder above this one, as modules: `python3 -m pilot.train`.

```sh
python3 -m pip install -r pilot/requirements.txt
python3 -m unittest pilot.test_pilot      # no key, no download, no GPU
```

## What is here

| file | role |
| --- | --- |
| `pairs.tsv.gz` | the 43,647 labelled pairs: `hint`, `target`, `split` (`train` or `test`), `gemma` and `deepseek` (each teacher's score, 0 to 100) |
| `common.py` | what the scripts share: the pairs file, the judge's instruction, one chat call, rank correlation and the interval that draws whole targets |
| `draw.py` | draws the pairs to label from a word game's score table |
| `label.py` | labels pairs with one teacher, 50 to a call, stopping at a spending cap |
| `train.py` | fine-tunes the encoder on the committed pairs and scores more pairs |
| `live.py` | measures a model that is asked one pair per call: latency, cost and scores |
| `compare.py` | compares series of scores with ratings and the broadcast, and measures how often a repeated question gets the same answer |
| `test_pilot.py` | checks that need no key: a local server stands in for the chat API |
| `requirements.txt` | the versions that ran |

## The pairs

`pairs.tsv.gz`, SHA-256 `d704a1207b20d85d54848ea5354c025c76a154ed10ca61b48a0e8ce6fda0b2d1`, is a gzipped TSV of 43,647 distinct ordered pairs (4,512 targets, 23,244 hints): 39,746 in `train` and 3,901 in `test`. The 268 targets of `test` never appear in `train`, so the test rows measure what the model does with a target it has not seen.

| | |
| --- | --- |
| teacher `gemma` | Gemma 4 31B (`google/gemma-4-31b-it`), Apache 2.0; mean score 35.0 |
| teacher `deepseek` | DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash`), MIT; mean score 36.4 |
| agreement of the two | Spearman 0.806 |
| labelled | 2026-12-13, through OpenRouter, 50 pairs to a call, temperature 0, reasoning off; $0.38 for both teachers and about five minutes |
| judge's instruction | `JUDGE` in `common.py`: a Korean game judge who scores from 0 to 100 how strongly the target comes to mind for an adult, in half-point steps |

Only words went to the teachers. The model that was trained uses the mean of the two scores.

How the pairs were drawn: for each of the table's answers, pairs from four bands of its scores (95 and up, 90 to 95, 80 to 90, 50 to 80), the nearest hints by word vector, and familiar words; then 2,500 more targets that are not answers of the game, each with hints that are near, far and random. Words are "familiar" if they are among the closest 400 hints of three answers or more (36,368 words; 32 of them have no vector, so their vector similarity is 0). The 365 pairs in the held-out list, in either direction, are never drawn, and every target in that list, with 120 more answers drawn at random, forms `test`. A pair that people rated but the list does not name could still be drawn.

## Repeat it

**Training** reads only `pairs.tsv.gz` and downloads `klue/roberta-base` at the pinned revision `02f94ba5e3fcb7e2a58a390b8639b0fac974a8da`. Seeds, batch size (64), learning rate (3e-5), loss (Huber, delta 0.15) and 4 epochs are the defaults. KLUE RoBERTa large was trained with other settings, 3 epochs at 2e-5, see below. It picks CUDA, then Apple's GPU, then the CPU. The default revision belongs to the base model; any other `--model` needs its own `--revision`, or the script refuses. The larger encoder, as it was trained:

```sh
python3 -m pilot.train --model klue/roberta-large --revision 28d911204e9022eda172571ca8cc61eaffd942f7 --epochs 3 --lr 2e-5
```

```sh
python3 -m pilot.train --score judgements.json --scores-out trained.json --save model-folder
```

It prints, after each epoch, Spearman's rank correlation with the teachers' mean on a fifteenth of the training targets and on the unseen targets of `test`. `--score` takes a TSV with `hint` and `target` columns, or a judgements file (below), and writes a score by row number.

**Labelling again** costs money, about $0.38 for all pairs and two teachers. `label.py` and `live.py` are run by hand only: the library's scoring code, its checks and CI never run them, and the pilot's own checks talk to a local stand-in server. The key comes from the environment and is never written anywhere:

```sh
OPENROUTER_API_KEY=... python3 -m pilot.label pairs-to-label.tsv gemma.json --model google/gemma-4-31b-it --cap 0.20
```

The output is rewritten after every finished batch, through a temporary file and a rename, so a killed run keeps what was paid for and continues from it. It stops at the cap, which counts the cost that the endpoint reports: an endpoint that reports none leaves the cap without effect, and the script says so. The labels of a new run will not be the same: a model's answer to the same question varies (see the repeat test below).

**Drawing** needs the score table of the word game that uses this library:

```sh
python3 -m pilot.draw --table <table folder> --held-out held-out.tsv --fasttext cc.ko.300.vec.gz --cache vectors.npy --out pairs-to-label.tsv
```

- `--table` was the folder of the game's shipped table, edition `expanded-2012-v2`: `association.json.gz` (its words, and its answers with their nearest hints) and `scores.manifest.json` with the shards of half-point scores. The script needs nothing else of the game.
- `--held-out` was every pair that people or the broadcast had rated, one `hint<TAB>target` per line (365 lines, 158 targets): the 75 broadcast clues, 80 orderings with both hints, and 134 pairs of WS-353. Those targets became `test` and those pairs were never drawn. A line with one word names a target only. The file is not here, see below.
- `--fasttext` was fastText's `cc.ko.300.vec.gz` (CC BY-SA 3.0); `--cache` keeps the vocabulary's vectors for the next run.

With those inputs the script draws exactly the pairs of `pairs.tsv.gz`, in the same order. The seed is fixed.

**Comparing** needs ratings that are not committed. `judgements.json` is a list of `[hint, target, [[tag, value], ...]]`; the tags `ws`, `fit`, `hold` and `closer` are described in `python3 -m pilot.compare --help`. `live.py` and `label.py` accept the same file for their pairs.

```sh
python3 -m pilot.compare judgements.json --table <table folder> --blend \
    --series trained=trained.json --series gemma-live=live.json:google/gemma-4-31b-it@zero
python3 -m pilot.compare --repeat first-run.json second-run.json anthropic/claude-haiku-5.5@zero
```

## Results

Measured 2026-12-13. Pairs whose targets are in the human tests were kept out of training.

| engine | setting | WS-353, 134 pairs | broadcast, 38 pairs | unseen targets against the teachers, 3,901 pairs |
| --- | --- | ---: | ---: | ---: |
| the library's statistics (the current table) | no training | 0.734 | 0.705 | 0.796 |
| live Gemma 4 31B, one call per pair | no training, instruction alone | 0.841 | 0.763 | - |
| live Claude Haiku 5.5 | no training, instruction alone | 0.813 | 0.729 | - |
| **trained**, KLUE RoBERTa base | **first run: 4 epochs, 3e-5** | **0.832** | 0.797 | **0.856** |
| trained + the current table | the same run, both scores standardised and added | 0.826 | 0.838 | - |
| trained, KLUE RoBERTa large | first run: 3 epochs, 2e-5 | 0.802 | 0.787 | 0.878 |

**About the broadcast column.** The current table was itself fitted on 28 of the 38 broadcast pairs, so it is not a fair opponent there, and it is not shown that the trained model does better on them. On the 10 pairs that were held back from that fitting the trained model gets 0.607 and the table 0.877 (difference -0.270, interval [-0.919, 0.302]): too few pairs to say, but the point estimate favours the table. "Trained + the current table" also uses the table's fit.

The numbers are Spearman's rank correlation. The two human sets are WS-353 (a Korean translation, 134 of its pairs can be read by the table) and clues from a broadcast word game (75 clues, 38 of them readable by the table; every figure on the broadcast uses those 38).

**Differences from the current table, with 95% intervals.** The trained figures are of the first run (4 epochs at 3e-5); the repeat with the defaults gave WS-353 +0.103 [0.028, 0.182] and broadcast +0.109 [-0.104, 0.309]. The intervals draw whole targets (88 targets for WS-353, 11 for the broadcast):

- trained against the table on WS-353: **+0.098 [0.021, 0.180]**;
- trained against the table on the broadcast: +0.093 [-0.128, 0.314], which includes zero, so the broadcast clues show no gain;
- live Gemma 4 31B against the table: WS-353 +0.107 [0.031, 0.193], broadcast +0.058 [-0.137, 0.149].

**The larger encoder.** KLUE RoBERTa large (revision `28d911204e9022eda172571ca8cc61eaffd942f7`), 3 epochs at 2e-5, gives 0.878 on the unseen targets but 0.802 on WS-353 and 0.787 on the broadcast clues, against 0.856, 0.832 and 0.797 for base (4 epochs at 3e-5). The two were trained with different settings, so this is not a pure test of size: the learning rate and the number of epochs differ as well. Its learning curve on the unseen targets was 0.858, 0.874 and 0.878 after epochs 1 to 3, still rising a little. Read with that care, large agrees better with the teachers and no better with people, and it is three times as large and slower, so base stays the choice. This run was not repeated for this folder.

**More pairs help.** With a quarter, half and all of the pairs the unseen-target figure is 0.804, 0.838 and 0.856 (all three first runs of 4 epochs at 3e-5; a quarter and a half with `--fraction`; the quarter took 131 s and the half 257 s). More pairs also meant more training steps, since the number of epochs was the same, so this does not separate the value of new pairs from the value of more steps..

**Speed and cost.** Live, one pair a call: 0.34 s at the median with Gemma 4 31B and 0.62 s with Claude Haiku 5.5; $0.023 and $0.034 per 1,000 pairs. The trained model has 110.6 million parameters (442 MB), and scored one pair in 61 ms on a CPU while the machine was busy. Training took 380 s (4 epochs, 3e-5) on an Apple M1 Max in the first run.

**Repeating the training here.** With the defaults (4 epochs at 3e-5) and the committed pairs, one run on an Apple GPU took 448 s and gave **0.859** on the unseen targets against 0.856 in the first run. Its learning curve on the unseen targets was 0.827, 0.846, 0.857 and 0.859 after epochs 1 to 4. Before the defaults were corrected, three runs with other settings were made; they are kept because they show that the result does not hang on one setting:

| run | epochs, learning rate | unseen targets | WS-353, 134 pairs | broadcast, 38 pairs | flipped orderings | time |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| first run (the table above) | 4, 3e-5 | 0.856 | 0.832 | 0.797 | 4 of 80 | 380 s |
| repeat with the defaults | 4, 3e-5 | 0.859 | 0.837 | 0.813 | 4 of 80 | 448 s |
| earlier run A | 3, 2e-5 | 0.855 | 0.835 | 0.764 | 2 of 80 | 211 s |
| earlier run B | 3, 2e-5 | 0.856 | 0.839 | 0.773 | 2 of 80 | 266 s |
| earlier run C | 4, 2e-5 | 0.855 | not measured | not measured | not measured | 410 s |

The curves of the unseen targets, by epoch: run A 0.829, 0.849, 0.855; run B 0.834, 0.850, 0.856; run C 0.826, 0.846, 0.853, 0.855. The repeat with the defaults differs from the first run by 0.003 on the unseen targets, 0.005 on WS-353 and 0.016 on the broadcast, with the same 4 flips. The two runs at 2e-5 gave a lower broadcast figure (0.764 and 0.773) and 2 flips; with 38 pairs this is not a difference one can rely on.

## Limits

- **No gain on the broadcast clues is shown.** It rests on 38 pairs and 11 targets, the interval of the difference, [-0.128, 0.314], contains zero, the current table was fitted on 28 of those pairs, and on the 10 held back the table does better (0.877 against 0.607). Only the WS-353 difference has an interval above zero.
- **Language models may have seen WS-353.** It is public and old, so the live models and the teachers may have met it. The broadcast clues are less likely to be in a training set, but they are few.
- **Training does not repeat to the digit.** The seeds are fixed, but a GPU does not add numbers in a fixed order. The figure on the unseen targets repeated within 0.004 over five runs and three settings. The figures on the 134 and 38 human pairs move more, because each is decided by few targets: the broadcast figure was 0.764 to 0.813 over four runs, and the flipped orderings 2 to 4 of 80.
- **The trained model flips 4 of 80 everyday orderings** (in a pair of hints for one target, it gave the farther hint the higher score), where the current table flips none of the 67 it can read. The live models flip 0 to 1.
- **A repeated question gets another answer.** The same question to Claude Haiku 5.5 twice gave the same score 36% of the time, 4 points apart on average and 80 at most (rank correlation 0.96). A game that asks a live model has to keep the first answer.
- **The scores are the teachers'.** The model learns what two language models think of a pair, so it takes over what they get wrong. The unseen-target figure is against the same teachers.
- **The pairs were drawn by the table's scores and the vectors**, so they favour the pairs the table finds close; the table's own figure against the teachers (0.796) is helped by this.
- **Whether the weights of a fine-tuned KLUE model may be published is not known**: the benchmark is CC BY-SA 4.0, but the model page names no licence. No weights are in the repository.

## Two attempts that failed

1. **Raising or blending the current table by the position of the hint inside its answer.** A small gain on a table that is being replaced. It exposed answers with no 95% word (315 of them, 126 for 나무), which became a requirement for the new scale instead.
2. **Two short vectors for each word**, one as hint and one as target (128 numbers each), learned as projections of public word vectors on the teachers' scores, in 3 runs averaged. Three feature sets were tried: fastText's Korean vectors, a multilingual text-embedding model (Apache licence), and both joined. They were measured again for this folder, with one rule for a word that has no vector: the pairs that hold it are left out of that series' figures (12 of the 365 rated pairs, so the orderings are counted out of 72), and nothing is filled in.

   | features | unseen targets, two-vector | unseen targets, plain cosine | WS-353, two-vector (plain cosine) | broadcast, 38 pairs, two-vector (plain cosine) | flipped orderings of 72, two-vector (plain cosine) |
   | --- | ---: | ---: | ---: | ---: | ---: |
   | fastText | 0.682 | 0.687 | 0.625 (0.558) | 0.643 (0.581) | 14 (13) |
   | embedding model | 0.442 | 0.469 | 0.484 (0.508) | 0.386 (0.329) | 19 (20) |
   | both | 0.656 | 0.703 | 0.595 (0.585) | 0.681 (0.478) | 13 (12) |

   The first two columns are rank correlations with the teachers on the unseen targets; the others are against people and the broadcast. These are runs made for this folder, so they differ a little from the first ones. For comparison the current table has 0.734 on WS-353, 0.705 on the broadcast and no flipped ordering of the 67 it can read, and the trained encoder has 0.837, 0.813 and 4 flipped of 80. The two-vector model is no better than the plain cosine of its own features on unseen targets (fastText 0.68 against 0.69, embedding model 0.44 against 0.47, both 0.66 against 0.70), it is below the current table on WS-353 for every feature set, and it flips 13 to 19 of 72 orderings. An earlier count with the original script, which filled the 12 unreadable pairs with the median score of the series, gave 17 to 24 of 80. The trained encoder, which reads the two words together, does better on WS-353 and flips fewer orderings, though it still flips 4 of 80.

A port of the statistics to Go or Rust was considered and not tried: a lookup already takes about 1 microsecond.

## Not included, and why

- **The ratings and the broadcast clues** (the held-out list and `judgements.json`), and every file made with them. The one exception is the 14 worked examples of the live judge in `common.py`: they are broadcast clues with their percentages, which are already public in this repository. Everything else: the scores of the live models, the teachers on those pairs and the trained model's scores on them. The WS-353 translation and its scores have unclear terms, and these files list its pairs and scores. The figures above stand in their place.
- **Model weights, downloaded vectors and the game's table**: large, and some have terms of their own. The scripts name each model and revision, and the table's folder is an argument.
- **An API key.** The scripts read `OPENROUTER_API_KEY`.
- **The scripts of the two failed attempts**, and the calibration curve of a rating to the broadcast's percentages: they are described above, and none is needed to repeat the result.
