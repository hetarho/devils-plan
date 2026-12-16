# Korean association comparisons for Hidden Word (GAMES-31)

`association_check.py` decides whether a candidate score edition may replace the current one. It fits nothing.
Locked on 2026-12-16, before any feature or coefficient was selected for a candidate.

**Current state: no independent human judgement exists, so no candidate can pass.** Development goes on; promotion waits.

## Run

Needs the packages in `word-similarity/requirements.txt`. From this folder:

```sh
python3 association_check.py report --baseline editions/expanded-2012-v2 --candidate <dir> \
    [--judgements judgements.tsv] [--fitted fitting-pairs.tsv.gz] [--observed observed-associations.sqlite] \
    [--ws353 ws353.csv] [--out report.json]
python3 association_check.py sheet --out-dir <dir> [--judgements judgements.tsv]
python3 association_check.py import --sheet filled.tsv --source "<who judged, when, how>" --out judgements.tsv
python3 association_check.py lock
python3 -m unittest test_association_check
```

`report` exits 0 on `pass`, 1 on `fail` and 3 on `insufficient-evidence` (2 is a usage or input error). A measured
failure gives `fail` even when evidence is also missing. Only `pass` sets `promote`.

## What decides

| check | fails when | evidence is insufficient when |
| --- | --- | --- |
| reference cases | 활 or 화살 → 양궁, or 천연고무 → 고무, does not rise, or does not beat every rival (농구, 탁구; 플라스틱); 양궁 or 고무 has fewer than five other words at 95% or more | a case is missing from a table, or the baseline does not reproduce the recorded v2 score |
| everyday orderings (`orderings.tsv`) | the candidate reverses any pair it can read; a tie is not a reversal | it cannot read a pair the baseline reads |
| independent choices | overall or direct agreement is not strictly higher; indirect agreement is lower | a frozen comparison is unjudged, a cell is missing, a group is absent, or a row is duplicated, contradictory, without a source or not frozen |
| weak controls | a larger share of them reaches 95% | - |
| overlap | - | a frozen target is in an inspected set, or in the `--fitted` pairs, or a frozen pair is there reversed |

Agreement scores a win 1, a tie 0.5 and a loss 0. The report gives each edition's agreement and the paired change,
overall and per group, with a 95% interval that resamples whole targets (the library's fixed seed and 10,000 draws).
The weak control of a comparison is the hint that people did not choose. The decision digest binds the verdict to the
digests of both tables (an edition's shards are verified first), the cases, the orderings and the judgements.
T429 adds the play checks.

## Sources and allowed use

| set | source | allowed use |
| --- | --- | --- |
| public reference cases, 16 rows in `association-cases.tsv` | the examples of GAMES-31 and their v2 scores | diagnostics only; never passed to fitting |
| everyday orderings, `orderings.tsv`, 80 pairs | written for the site before any fit | the no-reversal check and reporting; never fitting; the file is unchanged |
| broadcast clues, `broadcast-scores.tsv` and `broadcast-holdout.tsv` | broadcast captions | already fitted or inspected; never independent evidence |
| survey associations, `observed-associations.sqlite` on `research/hidden-word-20261209` | Korean first responses, prompted ratings, translated norms | inspected benchmarks; reporting only; not copied here |
| WS-353 Korean translation | source and licence unconfirmed, not committed | inspected benchmark; reporting only |
| pilot pairs, `word-similarity/pilot/pairs.tsv.gz` | two language models' scores (weak labels, not people) | fitting and development, only after the frozen targets are removed |
| frozen comparisons, 48 rows in `association-cases.tsv` | pairs written on 2026-12-16 by the implementing agent from language knowledge, with no score read; only that each word is in the vocabulary was checked. **No labels yet.** | the sealed test; judged by people, run once by T429; never fitting, pilot training or development |

## Split by target and group counts

| split | targets | comparisons or rows |
| --- | ---: | ---: |
| sealed test, direct (direct clue against a topical rival) | 24 | 24 |
| sealed test, indirect (clear against weak clue through one concept) | 24 | 24 |
| public diagnostics: 양궁, 고무, 활 (the 주몽 → 활 step) | 3 | 16 |
| inspected benchmarks: the targets of the broadcast clues, orderings, surveys and WS-353 | - | report only |
| everything else | - | fitting and development |

Direct comparisons cover the kinds part, material, use, place, shape, pairing, tool, action and source (column `kind`).
Indirect ones each name their shared concept (column `bridge`). A pair is stored in dictionary order, so the file records
no expected winner.

No frozen target is a reference target, a broadcast or ordering target, a cue or response of the survey file (SHA-256
`3f3ea0d36bdb1924df197131d2a31ffdde185f8d7501ded358f444ff0c868b29`), or a target of the pilot's `test` split, which
holds the WS-353 targets. The words of the WS-353 translation that are not targets there were not checked: give
`--ws353` when the file is at hand.

**The committed pilot pairs do hold these targets.** All 48 are in its `train` split: 681 of the 43,647 rows have a frozen
target, 9 of them are a frozen pair with a model's label, and 4 more rows are a frozen pair reversed (`pairs.tsv.gz`
SHA-256 `d704a1207b20d85d54848ea5354c025c76a154ed10ca61b48a0e8ce6fda0b2d1`). Remove every such row before any fit, and
give the pairs that were used to `--fitted`. A model trained on the file as it is cannot be the candidate. The list of
frozen targets is `{target for target, _ in load_cases()[1]}`.

## Lock

| file | SHA-256 |
| --- | --- |
| `association-cases.tsv` | `b927cf58cbb3ad8d58cd2e71977000304a5833ea29fdd3ed40f66032fe2ea221` |
| `orderings.tsv` | `b737118ed14d3f3b5a3a1b7e944d4d4301cc0fff7c90f63b78c238681b721c03` |
| blind sheet (below) | `65dc69a3d77f274f472b750efca421c69c5d3e98d17c0076aa0741e1877447aa` |

A change to a frozen comparison after a candidate's scores were read ends its independence.

## Collect the judgements

Give a rater the sheet below, or `sheet`'s `blind-sheet.tsv`, and nothing else from this repository. The question is:
**어느 힌트를 들었을 때 정답이 더 강하게 떠오르나요? A 또는 B.** Do not ask for a name or any other identity, and do not
collect ratings on the site. Keep one row per comparison: with several raters, enter the majority choice of an odd number
of them and name the count in `--source`. Keep the filled sheet outside the repository and unread by whoever builds the
candidate until T429; commit aggregate results only.

```tsv
item	target	hint_a	hint_b	choice
1	주걱	밥솥	국자	
2	면도기	턱	할아버지	
3	리모컨	소파	아나운서	
4	소방차	캠핑	방화	
5	케이크	나이	촛불	
6	고드름	처마	눈보라	
7	윷놀이	연날리기	말판	
8	낚싯대	갯벌	미끼	
9	우주비행사	블랙홀	아폴로	
10	미용사	샴푸	염색	
11	눈사람	당근	스키장	
12	낙엽	빗자루	등산	
13	역도	바벨	체육관	
14	캐리어	휴양지	여권	
15	벌집	곤충	육각형	
16	모기장	말라리아	피	
17	마이크	가수	소음	
18	선풍기	에어컨	날개	
19	침낭	야영	장작	
20	목수	대패	건축	
21	소화제	과식	명절	
22	거미줄	먼지	거미	
23	가습기	건조	여름	
24	소화기	안전	화재	
25	철봉	운동장	턱걸이	
26	트로피	결승전	환호	
27	뚝배기	항아리	찌개	
28	택배	우편	홈쇼핑	
29	어부	그물	항구	
30	텀블러	원두	카페	
31	송편	추석	한과	
32	판사	판결	경찰	
33	붕대	병원	상처	
34	기와	지붕	벽돌	
35	온도계	수은	날씨	
36	사우나	운동	수건	
37	달력	수첩	날짜	
38	비옷	무지개	장마	
39	다리미	화상	주름	
40	등산화	단풍	정상	
41	선글라스	광합성	해변	
42	돋보기안경	노안	도서관	
43	세탁소	와이셔츠	패션	
44	부케	장미	신부	
45	목발	휠체어	깁스	
46	국자	배식	해장	
47	수영장	올림픽	튜브	
48	빨래집게	세제	건조대	
```

Judgements with documented provenance that nobody has used can be given directly in the import format, when each row is
one of the frozen comparisons (`bridge` may stay empty):

```tsv
target	closer	farther	group	source	bridge
<target>	<hint chosen>	<other hint>	direct	<who judged, when, how>	
<target>	<hint chosen>	<other hint>	indirect	<who judged, when, how>	<shared concept>
```

## The current edition against itself

Measured 2026-12-16 with `expanded-2012-v2` as both inputs, `--observed` included: `fail`, not promoted (4.3 s, about 0.8 GB of memory).

| hint → answer | score | | hint → answer | score |
| --- | ---: | --- | --- | ---: |
| 활 → 양궁 | 93.5 | | 천연고무 → 고무 | 92.5 |
| 화살 → 양궁 | 87 | | 플라스틱 → 고무 | 95.5 |
| 농구 → 양궁 | 95 | | 라텍스 → 고무 | 95 |
| 탁구 → 양궁 | 95 | | 탄력 → 고무 | 95 |
| 석궁 → 양궁 | 85 | | 생고무 → 고무 | 96.5 |
| 주몽 → 양궁 | 52.5 | | 고무나무 → 고무 | 97.5 |
| 국궁 → 양궁 | 95.5 | | 탄성 → 고무 | 94.5 |
| 주몽 → 활 | 89 | | 타이어 → 고무 | 93 |

- Five qualifying hints each. 양궁: 국궁, 경기, 농구, 탁구, 펜싱. 고무: 고무나무, 생고무, 플라스틱, 라텍스, 탄력.
- No improvement: 활, 화살 and 천연고무 do not rise and do not beat their rivals (8 failures).
- Orderings: 67 of 80 can be read, 0 reversed, 2 ties (기차: 열차 and 철도; 의자: 안락의자 and 등받이), the same on both sides.
- Missing: all 48 independent judgements, so both groups are unmeasured.
