"""Measure a frozen candidate edition and decide pass, fail or insufficient evidence (GAMES-31, GAMES-20, GAMES-22).

Nothing here fits anything, and nothing writes a released table. <build> is the folder `<work>/<key>` that
`build.py --candidate-profile --work` wrote. Each step saves one evidence file that names what it read: the two tables,
or, for `evidence`, the input files of the build (it needs no finished table and can run beside the build):

    python3 association_report.py tables   --build <build> --out tables.json [--observed db] [--ws353 csv]
    python3 association_check.py  report   --baseline editions/expanded-2012-v2 --candidate <build>/editions/... \
        --fitted <pairs> --out check.json
    python3 association_report.py evidence --out evidence.json <the source flags of build.py>
    python3 association_report.py play     --build <build> --tree <empty folder> --out play.json
    python3 association_report.py decide   --build <build> --tables tables.json --check check.json \
        --evidence evidence.json --play play.json --out association-results.json

`decide` verifies every shard again and takes no evidence measured on other tables or inputs. It exits 0 on pass,
1 on fail and 3 on insufficient evidence. Only `pass` promotes; anything else retains the baseline.
"""

import argparse
import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

import association_build
import association_check as check
import evaluate_direction
import score_shards

HERE = Path(__file__).parent
BASELINE = HERE / "editions" / "expanded-2012-v2"
ENGINE = HERE.parents[2] / "packages" / "engine"
NAMES = ("baseline", "candidate")
INPUTS = ("tables", "check", "evidence", "play")
CONDITIONS = ("complete-data", "public-examples", "ordering", "independent-test", "eligibility", "deal", "bot-rules")
LEVELS = ("beginner", "easy", "normal", "hard", "expert")  # weakest first (GAMES-11)
MATCHES, TOLERANCE, TARGET = 400, 0.05, 0.5  # GAMES-20
DEALS, DEAL_WORDS, MINIMUM_ANSWERS = 6, 30, 2000  # GAMES-22
ROWS, WIDTH = score_shards.VOCABULARY_ROWS, 2012
BLOCK = 20_000


def candidate_folder(build):
    return Path(build) / "editions" / association_build.EDITION


def folders(args):
    return {"baseline": Path(args.baseline), "candidate": candidate_folder(args.build)}


def digests_of(paths):
    """The identity of both tables; an edition's shards are verified on the way."""
    return {name: check.table_digests(path) for name, path in paths.items()}


def write_json(path, value):
    text = json.dumps(value, ensure_ascii=False, indent=1, sort_keys=True) + "\n"
    Path(path).write_text(text, encoding="utf-8")


# --- the full tables ---------------------------------------------------------------------------------------------


def scan(table):
    """One pass over every cell. `high` counts the words at 95% or more besides the answer; a column is `inexact`
    without its one 100% on the answer's own row, and `unordered` when its nearest list is not its closest words."""
    answers = list(table.answers)
    columns = [table.answers[answer] for answer in answers]
    matrix = np.asarray(table.matrix)[:, columns]
    high = (matrix >= check.HIGH * 2).sum(axis=0)
    exact = (matrix >= association_build.EXACT).sum(axis=0)
    counts, inexact, unordered = {}, [], []
    for column, answer in enumerate(answers):
        values = matrix[:, column].astype(int)
        own = table.words.get(answer)
        counts[answer] = int(high[column]) - int(own is not None and values[own] >= check.HIGH * 2)
        if own is None or exact[column] != 1 or values[own] != association_build.EXACT:
            inexact.append(answer)
        near = table.raw["answers"][answer].get("nearest")
        if near is None or own is None:
            continue
        listed = values[near]
        rest = values.copy()
        rest[near] = -1
        rest[own] = -1
        if own in near or np.any(np.diff(listed) > 0) or (len(near) and rest.max(initial=-1) > listed.min()):
            unordered.append(answer)
    return {"high": counts, "inexact": inexact, "unordered": unordered}


def compare_tables(baseline, candidate, found):
    """What changed between two tables that hold the same words and answers in the same order."""
    out = {name: summary(found[name]) for name in NAMES}
    gained = lost = changed = 0
    for start in range(0, len(baseline.words), BLOCK):
        before = np.asarray(baseline.matrix[start:start + BLOCK])
        after = np.asarray(candidate.matrix[start:start + BLOCK])
        changed += int(np.count_nonzero(before != after))
        high_before, high_after = before >= check.HIGH * 2, after >= check.HIGH * 2
        gained += int(np.count_nonzero(high_after & ~high_before))
        lost += int(np.count_nonzero(high_before & ~high_after))
    out["cells"] = {"all": int(baseline.matrix.size), "changed": changed, "high_gained": gained, "high_lost": lost}
    for label, least in (("dealable", check.QUALIFYING), ("any_high", 1)):
        before = {a for a, n in found["baseline"]["high"].items() if n >= least}
        after = {a for a, n in found["candidate"]["high"].items() if n >= least}
        out[label] = {"gained": sorted(after - before), "lost": sorted(before - after), "kept": len(before & after)}
    return out


def summary(found):
    counts = np.array(list(found["high"].values()))
    return {
        "answers": len(counts),
        "non_exact_95_cells": int(counts.sum()),
        "per_answer_min_q25_median_q75_q90_max": evaluate_direction.quantiles(counts),
        "answers_without_95": int((counts == 0).sum()),
        "dealable": int((counts >= check.QUALIFYING).sum()),
        "inexact": found["inexact"],
        "unordered_nearest": found["unordered"],
    }


def reference_columns(tables, public):
    """For each reference answer and edition: its score and every word at 95% or more."""
    out = {}
    for answer in sorted({case["target"] for case in public if case["role"] == "direct"}):
        out[answer] = {}
        for name, table in tables.items():
            found = check.qualifying_hints(table, answer, list(table.words))
            out[answer][name] = {"qualifying": len(found), "hints": found}
    return out


def reference_pairs(tables, public):
    """Both directions of every reference pair; the reverse is read only when the hint is itself an answer."""
    return [{"hint": case["hint"], "target": case["target"], "role": case["role"],
             **{name: table.percent(case["hint"], case["target"]) for name, table in tables.items()},
             "reverse": {name: table.percent(case["target"], case["hint"]) for name, table in tables.items()}}
            for case in public]


def benchmarks(paths, tables, observed=None, ws353=None):
    """GAMES-30's inspected sets, each with its own denominator. An empty slice is named as unmeasured."""
    args = argparse.Namespace(table=[f"{name}={paths[name]}" for name in NAMES], observed=observed, ws353=ws353,
                              holdout=HERE / "broadcast-holdout.tsv")
    if observed:
        captured = io.StringIO()
        with contextlib.redirect_stdout(captured):
            evaluate_direction.report(args)
        out = json.loads(captured.getvalue())
        for row in out["got-worse"].values():
            row["worse"] = len(row["worse"])  # the rows come from external survey files: counts only
    else:
        out = {name: {"orderings": evaluate_direction.score_orderings(table, check.ORDERINGS),
                      "broadcast holdout": evaluate_direction.score_holdout(table, args.holdout),
                      **({"ws353": evaluate_direction.score_ws353(table, ws353)} if ws353 else {})}
               for name, table in tables.items()}
    for name, table in tables.items():
        out[name]["broadcast fitted set"] = evaluate_direction.score_holdout(table, HERE / "broadcast-scores.tsv")
    names = ["first-response adult", "first-response child (park)", "first-response child (school 1992)",
             "prompted ratings", "translated reciprocal", "orderings", "ws353", "broadcast holdout",
             "broadcast fitted set"]
    out["unmeasured"] = [
        f"{name}: {slice_}" for name in NAMES for slice_ in names
        if not any(out[name].get(slice_, {}).get(key) for key in ("n", "scoreable", "pairs", "clues"))
    ] + [f"{name}: low broadcast scores (below 60%) in {slice_}" for name in NAMES
         for slice_ in ("broadcast holdout", "broadcast fitted set") if not out[name][slice_]["low"]]
    return out


def build_record(build):
    read = lambda name: json.loads((Path(build) / name).read_text(encoding="utf-8"))
    return {"identity": read("identity.json"), "output": read(association_build.OUTPUT)}


def measure_tables(args):
    paths = folders(args)
    digests = digests_of(paths)
    tables = {name: evaluate_direction.Table(path) for name, path in paths.items()}
    baseline, candidate = tables["baseline"], tables["candidate"]
    if list(baseline.words) != list(candidate.words) or list(baseline.answers) != list(candidate.answers):
        raise SystemExit("the two tables do not hold the same words and answers in the same order")
    public, _ = check.load_cases()
    found = {name: scan(table) for name, table in tables.items()}
    write_json(args.out, {
        "tables": digests,
        "build": build_record(args.build),
        "rows": len(candidate.words),
        "width": len(candidate.answers),
        "comparison": compare_tables(baseline, candidate, found),
        "dealable": {name: [a for a, n in found[name]["high"].items() if n >= check.QUALIFYING] for name in NAMES},
        "references": reference_columns(tables, public),
        "pairs": reference_pairs(tables, public),
        "benchmarks": benchmarks(paths, tables, args.observed, args.ws353),
        "inputs": {name: check.digest(path) for name, path in
                   (("observed", args.observed), ("ws353", args.ws353),
                    ("broadcast-holdout", HERE / "broadcast-holdout.tsv"),
                    ("broadcast-scores", HERE / "broadcast-scores.tsv")) if path},
    })


# --- the evidence behind the reference pairs --------------------------------------------------------------------


def contributions(profile, evidence, rows, row):
    """One hint's similarity split into weight x scaled value per signal and channel, on its closest sense."""
    from word_similarity.closest_sense import DEPTHS, SIGNALS, WORD_SIGNALS, scaled

    word, sense = scaled(evidence, np.array(profile["base_tables"]))
    weights, count = np.asarray(profile["base_weights"]), len(WORD_SIGNALS)
    best = int((sense[:, row] @ weights[count:]).argmax())
    values = np.r_[word[row], sense[best, row]]
    out = {name: float(weight * value) for name, weight, value in zip(SIGNALS, weights, values)}
    for name, weight in profile["channel_weights"].items():
        out[name] = float(weight * np.interp(rows[name][row], profile["channel_tables"][name], DEPTHS))
    return out


def measure_evidence(args):
    """Scores the reference pairs under both profiles from the build's own sources (minutes, about 4 GB)."""
    import build
    from word_similarity import PROFILE, load_profile, read_sources, read_vocabulary
    from word_similarity.scorer import encode, total_similarity

    profiles = {"baseline": load_profile(PROFILE), "candidate": load_profile(args.candidate_profile)}
    words = build.check_directional_inputs(profiles["candidate"], args)
    files = {name: check.digest(path) for name, path in build.candidate_files(args).items()}
    public, _ = check.load_cases()
    targets = sorted({case["target"] for case in public})
    vectors, compounds = read_vocabulary(args.vectors, args.nouns)
    sources = read_sources(vectors, compounds, set(targets), args.dictionary, args.corpus, args.gloss_model,
                           args.gloss_tokenizer)
    build.attach_channels(sources, profiles["candidate"], args, words)  # its channels include the baseline's
    pairs, mismatched = [], []
    for target in targets:
        column = sources.signals.indices[target]
        signal = sources.evidence.for_target(target)
        rows = sources.channels.rows(target, column)
        similarity = {name: total_similarity(profile, signal, rows) for name, profile in profiles.items()}
        for case in (case for case in public if case["target"] == target):
            row = sources.signals.indices[case["hint"]]
            entry = {"hint": case["hint"], "target": target}
            for name, profile in profiles.items():
                parts = contributions(profile, signal, rows, row)
                value = float(similarity[name][row])
                score = float(encode(profile, similarity[name][row:row + 1])[0]) / 2
                if abs(sum(parts.values()) - value) > 1e-4:
                    mismatched.append(f"{name}: the parts of {case['hint']} → {target} do not add up")
                entry[name] = {"score": score, "similarity": round(value, 4),
                               "parts": {key: round(part, 4) for key, part in parts.items()}}
            keys = {**entry["baseline"]["parts"], **entry["candidate"]["parts"]}
            entry["change"] = {key: round(entry["candidate"]["parts"].get(key, 0)
                                          - entry["baseline"]["parts"].get(key, 0), 4) for key in keys}
            pairs.append(entry)
    write_json(args.out, {"files": files, "pairs": pairs, "mismatched": mismatched,
                          "baseline_profile": check.digest(PROFILE)})


# --- seeded play ------------------------------------------------------------------------------------------------

# Reads the engine's own deal rule: its dealable answers and six consecutive deals of one room.
PROBE = """
import engine from '../src/games/word-compass.ts';
import { dealableAnswers } from '../src/games/word-compass/words.ts';
import { registerWordEdition } from './word-data.ts';

const edition = process.env.WORD_EDITION ?? '';
registerWordEdition(edition);
const players = Array.from({ length: 4 }, (_, seat) => ({ name: `bot${seat}`, bot: true }));
const deals: string[][] = [];
let refused: string | null = null;
for (let deal = 0; deal < %(deals)d; deal += 1) {
  const exclude = deals.slice(-5).flat();
  try {
    const options = { difficulty: '3' as const, edition, ...(exclude.length > 0 && { exclude }) };
    const { state } = engine.create(options, %(seed)d + deal, players, 0);
    deals.push(state.envelopes.flat() as string[]);
  } catch (error) {
    refused = String(error);
    break;
  }
}
console.log(JSON.stringify({ dealable: dealableAnswers(edition), deals, refused }));
"""


def make_tree(tree, paths):
    """A calibration copy of the engine whose word data holds both editions, the candidate included."""
    tree = Path(tree)
    shutil.copytree(ENGINE, tree / "packages" / "engine", ignore=shutil.ignore_patterns("node_modules"))
    data = tree / "apps" / "server" / "word-data"
    (data / "editions").mkdir(parents=True)
    for name in (score_shards.TABLE, "scores.bin"):
        (data / name).symlink_to((HERE / name).resolve())
    names = {}
    for name, path in paths.items():
        names[name] = json.loads((path / score_shards.MANIFEST).read_text(encoding="utf-8"))["edition"]
        (data / "editions" / names[name]).symlink_to(path.resolve())
    return tree / "packages" / "engine" / "calibration", names


def parse_rates(text):
    """`simulate.ts word-compass` rows: level, rate, target, 95% interval."""
    found = re.findall(r"^(\w+)\s+([\d.]+)%\s+[\d.]+%\s+([\d.]+)–\s*([\d.]+)%", text, re.MULTILINE)
    return {level: {"rate": round(float(rate) / 100, 4), "interval95": [float(low) / 100, float(high) / 100]}
            for level, rate, low, high in found}


def node(calibration, edition, *arguments):
    done = subprocess.run(["node", *arguments], cwd=calibration, env={**os.environ, "WORD_EDITION": edition},
                          capture_output=True, text=True)
    if done.returncode:
        raise SystemExit(f"{' '.join(arguments)} on {edition} failed:\n{done.stderr[-2000:]}")
    return done.stdout


def measure_play(args):
    paths = folders(args)
    digests = digests_of(paths)
    calibration, editions = make_tree(args.tree, paths)
    (calibration / "probe.ts").write_text(PROBE % {"deals": DEALS, "seed": args.seed}, encoding="utf-8")
    jobs = {}
    for name, edition in editions.items():
        jobs[name, "probe", ""] = (edition, "probe.ts")
        for level in LEVELS:
            jobs[name, "rate", level] = (edition, "simulate.ts", "word-compass", "--matches", str(args.matches),
                                         "--seed", str(args.seed), "--levels", level)
            jobs[name, "hints", level] = (edition, "word-hints.ts", "--matches", str(args.matches), "--seed",
                                          str(args.seed), "--levels", level, "--seats", "4")
    with ThreadPoolExecutor(args.workers) as pool:
        running = {key: pool.submit(node, calibration, *job) for key, job in jobs.items()}
        done = {}
        for key, future in running.items():
            done[key] = future.result()
            print(f"finished {' '.join(part for part in key if part)}", flush=True)
    out = {"tables": digests, "matches": args.matches, "seed": args.seed, "step": 3, "seats": 4,
           "editions": editions, "probe": {}, "rates": {}, "hints": {}}
    for name in NAMES:
        out["probe"][name] = json.loads(done[name, "probe", ""])
        out["rates"][name] = {}
        for level in LEVELS:
            out["rates"][name].update(parse_rates(done[name, "rate", level]))
        out["hints"][name] = {level: json.loads(done[name, "hints", level])[0] for level in LEVELS}
    write_json(args.out, out)


# --- the decision -----------------------------------------------------------------------------------------------


def check_group(message):
    """Which GAMES-31 condition a message of `association_check.report` belongs to."""
    if "everyday ordering" in message or "orderings that the baseline" in message:
        return "ordering"
    if "→" in message or "qualifying hints" in message or "reference case" in message:
        return "public-examples"
    return "independent-test"


def judge_tables(tables, evidence, add):
    candidate = tables["comparison"]["candidate"]
    output, identity = tables["build"]["output"], tables["build"]["identity"]
    if not (output.get("complete") and identity.get("complete")):
        add("complete-data", fail="the candidate is a slice, not the whole bank")
    if (tables["rows"], tables["width"]) != (ROWS, WIDTH):
        add("complete-data", fail=f"the table is {tables['rows']} x {tables['width']}, not {ROWS} x {WIDTH}")
    for key, text in (("inexact", "lack their one exact 100%"), ("unordered_nearest", "have a wrong nearest list")):
        if candidate[key]:
            add("complete-data", fail=f"{len(candidate[key])} columns {text}")
    digests = tables["tables"]["candidate"]
    if output.get("editionManifest") != digests.get("manifest") or output.get("table") != digests["table"]:
        add("complete-data", fail="the edition is not the one the output manifest records")
    if evidence:
        cells = {(pair["hint"], pair["target"]): pair for pair in tables["pairs"]}
        wrong = list(evidence["mismatched"])
        wrong += [f"{name}: {pair['hint']} → {pair['target']}" for pair in evidence["pairs"] for name in NAMES
                  if cells.get((pair["hint"], pair["target"]), {}).get(name) != pair[name]["score"]]
        if wrong or len(evidence["pairs"]) != len(cells):
            add("complete-data", fail=f"the evidence does not reproduce the table: {wrong or 'pairs are missing'}")


def judge_deals(tables, play, add):
    probe = play["probe"]["candidate"]
    scanned, dealt = set(tables["dealable"]["candidate"]), set(probe["dealable"])
    if scanned != dealt:
        add("eligibility", fail=f"the deal rule and the full scan differ on {len(scanned ^ dealt)} answers")
    for answer, found in tables["references"].items():
        if answer not in dealt:
            add("eligibility", fail=f"{answer} is not dealable: {found['candidate']['qualifying']} words at 95%")
    if tables["width"] < MINIMUM_ANSWERS:
        add("deal", fail=f"the bank holds {tables['width']} answers, fewer than {MINIMUM_ANSWERS}")
    deals = probe["deals"]
    words = [word for deal in deals for word in deal]
    if probe["refused"] or len(deals) != DEALS:
        add("deal", fail=f"only {len(deals)} of {DEALS} consecutive deals: {probe['refused']}")
    elif (any(len(deal) != DEAL_WORDS for deal in deals) or len(set(words)) != len(words)
          or not set(words) <= scanned):
        add("deal", fail="consecutive deals repeat a word, are short or deal an answer that is not eligible")


def judge_bots(play, add):
    if play["matches"] < MATCHES:
        add("bot-rules", gap=f"{play['matches']} matches per level, GAMES-20 needs {MATCHES}")
    for name in NAMES:
        missing = [level for level in LEVELS if level not in play["rates"][name] or level not in play["hints"][name]]
        if missing:
            add("bot-rules", gap=f"the {name} play lacks {', '.join(missing)}")
    rates = {level: row["rate"] for level, row in play["rates"]["candidate"].items()}
    if "normal" in rates and abs(rates["normal"] - TARGET) > TOLERANCE + 1e-9:
        add("bot-rules", fail=f"normal ranks {rates['normal']:.1%}, outside 45-55%")
    present = [level for level in LEVELS if level in rates]
    for weaker, stronger in zip(present, present[1:]):
        if rates[stronger] < rates[weaker]:
            add("bot-rules", fail=f"{stronger} ({rates[stronger]:.1%}) is weaker than {weaker} ({rates[weaker]:.1%})")


def decide(digests, inputs, locked, files):
    """The decision from the evidence files. `inputs` maps a name of INPUTS to its content or None; `digests` are the
    verified tables, `locked` the digests of the frozen comparison files and `files` those of the build's inputs. A
    missing or foreign file can never pass, and nothing is concluded from it."""
    failures = {name: [] for name in CONDITIONS}
    gaps = {name: [] for name in CONDITIONS}
    other = []

    def add(name, fail=None, gap=None):
        if fail:
            failures[name].append(fail)
        if gap:
            gaps[name].append(gap)

    used = {}
    for name in INPUTS:
        found = inputs.get(name)
        if found is None:
            other.append(f"missing input: {name}")
            continue
        named = found["binding"] if name == "check" else found.get("tables", {})
        if name == "evidence":
            if found["files"] != files:
                other.append("digest mismatch: evidence was read from other inputs than the build's")
            else:
                used[name] = found
        elif any(named.get(table) != digests[table] for table in NAMES):
            other.append(f"digest mismatch: {name} was measured on other tables")
        elif name == "check" and any(named.get(key) != value for key, value in locked.items()):
            other.append("digest mismatch: check read other comparisons than the locked ones")
        else:
            used[name] = found

    if "tables" in used:
        judge_tables(used["tables"], used.get("evidence"), add)
    if "check" in used:
        for kind, messages in (("fail", used["check"]["failures"]), ("gap", used["check"]["gaps"])):
            for message in messages:
                add(check_group(message), **{kind: message})
    if "tables" in used and "play" in used:
        judge_deals(used["tables"], used["play"], add)
    if "play" in used:
        judge_bots(used["play"], add)

    needs = {"complete-data": ("tables", "evidence"), "public-examples": ("check",), "ordering": ("check",),
             "independent-test": ("check",), "eligibility": ("tables", "play"), "deal": ("tables", "play"),
             "bot-rules": ("play",)}
    conditions = {}
    for name in CONDITIONS:
        status = ("fail" if failures[name] else
                  "unmeasured" if gaps[name] or not set(needs[name]) <= set(used) else "pass")
        conditions[name] = {"status": status, "failures": failures[name], "gaps": gaps[name]}
    states = {row["status"] for row in conditions.values()}
    verdict = "fail" if "fail" in states else "insufficient-evidence" if other or "unmeasured" in states else "pass"
    return {"verdict": verdict, "promote": verdict == "pass",
            "decision": "promote the candidate" if verdict == "pass" else "retain expanded-2012-v2",
            "failing": [name for name in CONDITIONS if conditions[name]["status"] == "fail"],
            "unmeasured": [name for name in CONDITIONS if conditions[name]["status"] == "unmeasured"],
            "gaps": other, "conditions": conditions}


def measurements(inputs):
    """The aggregate figures a results file commits: counts and scores, no answer list beyond gained and lost."""
    out = {}
    if inputs.get("tables"):
        tables = inputs["tables"]
        out["tables"] = {key: tables[key] for key in ("rows", "width", "comparison", "references", "pairs",
                                                      "benchmarks", "inputs")}
        out["candidate_manifest"] = tables["build"]
    if inputs.get("check"):
        found = inputs["check"]
        out["frozen_check"] = {"verdict": found["verdict"], "independent": found["independent"],
                               "orderings": found["orderings"], "overlap": found["overlap"],
                               "binding": found["binding"]}
    if inputs.get("evidence"):
        out["evidence"] = {key: inputs["evidence"][key] for key in ("pairs", "mismatched", "baseline_profile")}
    if inputs.get("play"):
        play = inputs["play"]
        out["play"] = {key: play[key] for key in ("matches", "seed", "step", "seats", "rates", "hints")}
        out["play"]["deals"] = {
            name: {"dealable": len(probe["dealable"]), "deals": len(probe["deals"]), "refused": probe["refused"],
                   "distinct_words": len({word for deal in probe["deals"] for word in deal}),
                   "reference_answers_dealable": {answer: answer in probe["dealable"] for answer in ("양궁", "고무")}}
            for name, probe in play["probe"].items()}
    return out


def decision_report(args):
    paths = folders(args)
    digests = digests_of(paths)
    inputs = {}
    for name in INPUTS:
        path = getattr(args, name)
        inputs[name] = json.loads(path.read_text(encoding="utf-8")) if path and path.is_file() else None
    locked = {"cases": check.digest(check.CASES), "orderings": check.digest(check.ORDERINGS)}
    identity = Path(args.build) / "identity.json"
    files = json.loads(identity.read_text(encoding="utf-8"))["files"] if identity.is_file() else None
    out = decide(digests, inputs, locked, files)
    code = [HERE / name for name in ("association_report.py", "association_check.py", "evaluate_direction.py")]
    out["hashes"] = {
        "tables": digests, **locked, "code": {path.name: check.digest(path) for path in code},
        "evidence_files": {name: check.digest(getattr(args, name)) for name in INPUTS if inputs[name] is not None},
    }
    out["measurements"] = measurements({name: inputs[name] for name in INPUTS
                                        if not any(gap.startswith(f"digest mismatch: {name}") for gap in out["gaps"])})
    write_json(args.out, out)
    print(json.dumps({key: out[key] for key in ("verdict", "decision", "failing", "unmeasured", "gaps")},
                     ensure_ascii=False, indent=1))
    return check.EXIT[out["verdict"]]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    commands = {}
    for name, run in (("tables", measure_tables), ("evidence", measure_evidence), ("play", measure_play),
                      ("decide", decision_report)):
        command = commands[name] = sub.add_parser(name)
        command.set_defaults(run=run)
        if name != "evidence":
            command.add_argument("--build", required=True, type=Path)
            command.add_argument("--baseline", default=BASELINE, type=Path)
        command.add_argument("--out", required=True, type=Path)
    commands["tables"].add_argument("--observed", type=Path)
    commands["tables"].add_argument("--ws353", type=Path)
    one = commands["evidence"]
    one.add_argument("vectors")
    one.add_argument("nouns", nargs="+")
    for name in ("--dictionary", "--gloss-model", "--gloss-tokenizer", "--directional", "--cloze-cache",
                 "--candidate-profile"):
        one.add_argument(name, required=True)
    one.add_argument("--corpus", nargs="+", required=True)
    one.set_defaults(cloze_model=None)
    commands["play"].add_argument("--tree", required=True, type=Path)
    commands["play"].add_argument("--matches", type=int, default=MATCHES)
    commands["play"].add_argument("--seed", type=int, default=429_000)
    commands["play"].add_argument("--workers", type=int, default=8)
    for name in INPUTS:
        commands["decide"].add_argument(f"--{name}", type=Path)
    args = parser.parse_args(argv)
    return args.run(args) or 0


if __name__ == "__main__":
    sys.exit(main())
