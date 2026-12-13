"""What the pilot scripts share: the pairs file, the judge's instruction, one call to a chat API and a few figures."""

import csv
import gzip
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
PAIRS = HERE / "pairs.tsv.gz"
TEACHERS = ("google/gemma-4-31b-it", "deepseek/deepseek-v4.1-flash")
ENCODER = "klue/roberta-base"
ENCODER_REVISION = "02f94ba5e3fcb7e2a58a390b8639b0fac974a8da"
ENDPOINT = "https://openrouter.ai/api/v1/chat/completions"
KEY_VARIABLE = "OPENROUTER_API_KEY"

# The judge's instruction, in Korean because the words are. It asks for one number from 0 to 100 in half-point steps.
JUDGE = """너는 한국어 단어 연상 게임의 심판이다. 힌트를 들었을 때 보통의 한국 성인에게 정답이 얼마나 강하게 떠오르는지 0~100점(0.5 단위)으로 매긴다.
뜻이 겹치는 정도, 함께 쓰이는 정도, 붙여서 한 단어나 표현이 되는 정도, 관계(종류·부분·장소·용도·원인·반대)를 모두 본다. 단어에 뜻이 여럿이면 두 단어가 가장 잘 이어지는 뜻으로 본다.
기준: 0~10 관계 없음, 50 느슨하게 관련, 80 분명히 관련, 90 매우 강하게 관련, 95 이상 거의 같은 말이거나 곧바로 떠오름. 숫자만 답한다."""
# Labelling asks for many pairs at once, so the instruction changes its last sentence.
JUDGE_BATCH = JUDGE.replace("숫자만 답한다.", "쌍마다 따로 판단하고 점수를 넓게 쓴다. 각 줄을 \"번호 점수\" 형식으로만, 빠짐없이 같은 순서로 답한다.")
# Worked examples for the live judge, as (hint, target, score). They are broadcast clues, so `compare` leaves their
# targets out of the broadcast figures of any series that was prompted with them.
EXAMPLES = [("삼투압", "나무", 48.5), ("바람", "나무", 78.5), ("질책", "나무", 2.5), ("소나무", "나무", 96.5),
            ("지구", "이별", 8.5), ("눈물", "이별", 94.5), ("노래", "이별", 84.5), ("영원", "이별", 62.5),
            ("각질", "목욕탕", 78.5), ("샤워", "목욕탕", 97.2), ("건설", "수도", 91.5), ("관리", "수도", 63.5),
            ("소설", "우비", 5.0), ("우산", "우비", 96.5)]
EXAMPLE_TARGETS = {target for _, target, _ in EXAMPLES}


def judge_with_examples():
    """The instruction followed by the worked examples."""
    shown = "\n".join(f"힌트 {hint}, 정답 {target} → {score}" for hint, target, score in EXAMPLES)
    return f"{JUDGE}\n예시:\n{shown}"


def read_pairs(path):
    """Rows of (hint, target, extra) from a tab-separated file with a header, plain or gzipped, or from a judgements JSON
    whose rows start with the hint and the target. The row number is the key of every output."""
    path = Path(path)
    if path.suffix == ".json":
        return [(row[0], row[1], row[2:]) for row in json.loads(path.read_text(encoding="utf-8"))]
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8", newline="") as stream:
        return [(row["hint"], row["target"], row) for row in csv.DictReader(stream, delimiter="\t")]


def read_labelled(path=PAIRS):
    """The committed pairs: hints, targets, splits and the mean of the two teachers' scores."""
    rows = [row for _, _, row in read_pairs(path)]
    hints, targets = [row["hint"] for row in rows], [row["target"] for row in rows]
    split = np.array([row["split"] for row in rows])
    scores = np.array([[float(row[name]) for name in ("gemma", "deepseek")] for row in rows])
    return hints, targets, split, scores


def api_key():
    """The key comes from the environment and is never written anywhere."""
    key = os.environ.get(KEY_VARIABLE, "").strip()
    if not key:
        raise SystemExit(f"set {KEY_VARIABLE} to your key")
    return key


def ask(model, system, user, max_tokens, endpoint=ENDPOINT, timeout=60):
    """One chat completion at temperature 0 with reasoning off. Returns a dict with `text`, `cost` (dollars, 0 when the
    endpoint reports none), `ms`, `usage` and `provider` (None when not reported). The key is read here, so a test can
    set it and point `endpoint` at a local server."""
    body = {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "max_tokens": max_tokens, "temperature": 0, "reasoning": {"enabled": False}, "usage": {"include": True}}
    request = urllib.request.Request(endpoint, json.dumps(body).encode(), {
        "Authorization": "Bearer " + api_key(), "Content-Type": "application/json"})
    start = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as answer:
            reply = json.load(answer)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"{error.code} {error.read()[:160].decode('utf-8', 'replace')}") from None
    milliseconds = (time.perf_counter() - start) * 1000
    if "choices" not in reply:
        raise RuntimeError(str(reply)[:160])
    usage = reply.get("usage", {})
    return {"text": reply["choices"][0]["message"].get("content") or "", "cost": usage.get("cost") or 0,
            "ms": milliseconds, "usage": usage, "provider": reply.get("provider")}


def first_score(text):
    """The first number of an answer, or None when it is missing or above 100."""
    found = re.search(r"\d+(?:\.\d+)?", text)
    return float(found[0]) if found and float(found[0]) <= 100 else None


def spearman(first, second):
    """Spearman's rank correlation, NaN (without a warning) when one side is constant."""
    import warnings
    from scipy.stats import spearmanr
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return float(spearmanr(first, second)[0])


def cluster_interval(statistic, groups, draws=2000, seed=5):
    """The 95% interval of `statistic(rows)`, drawing whole groups with replacement, because the pairs of one target
    depend on each other. `groups` gives each row's target."""
    rng, groups = np.random.default_rng(seed), np.asarray(groups)
    names = sorted(set(groups.tolist()))
    members = [np.flatnonzero(groups == name) for name in names]
    values = [statistic(np.concatenate([members[k] for k in rng.integers(len(names), size=len(names))]))
              for _ in range(draws)]
    return [round(float(x), 3) for x in np.nanpercentile(values, [2.5, 97.5])]


def read_table(folder):
    """A score table in the form the word game ships it: `association.json.gz` (its `words`, and its `answers` with the
    `nearest` hints of each) and `scores.manifest.json` with shards of half-point bytes. Returns the words, the answers
    in column order, the answer table and the score matrix (rows are words, columns are answers) in percent."""
    folder = Path(folder)
    with gzip.open(folder / "association.json.gz", "rt", encoding="utf-8") as stream:
        table = json.load(stream)
    manifest = json.loads((folder / "scores.manifest.json").read_text(encoding="utf-8"))
    width = manifest["width"]
    scores = np.concatenate([np.fromfile(folder / shard["path"], np.uint8).reshape(-1, width)
                             for shard in manifest["shards"]]) / 2
    return table["words"], list(table["answers"]), table["answers"], scores
