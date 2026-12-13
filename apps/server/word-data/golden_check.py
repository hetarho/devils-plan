#!/usr/bin/env python3
"""Prove that a code change moved no score byte, without any download.

The made-up language of the word-similarity library goes through the real scoring path: nouns, vectors, a
dictionary, articles, sentence postings, link graphs and a masked-word table become the nine meaning signals, the
closest dictionary sense, the five directional channels, the similarity and the half-point bytes. SHA-256 digests of
the results are compared with `golden.json`. The words mean nothing; only the sameness of the numbers matters.

    python3 golden_check.py                  # compare with golden.json; exits 1 on a difference
    python3 golden_check.py --selftest       # altered copies of the profile must all be caught
    python3 golden_check.py --profile FILE   # score with another profile
    python3 golden_check.py --write          # record new digests, only when a score change is intended

Needs NumPy and SciPy. The digests cover bytes and ranked lists, never raw similarities, whose last digits
differ between NumPy builds.
"""

import argparse
import copy
import hashlib
import json
import sys
import tempfile
from pathlib import Path

import numpy as np
import scipy

import library  # noqa: F401  (finds word_similarity)
import bot_clues
import build
from word_similarity import directional, fitting
from word_similarity.fixture import TOPICS, MadeUpSources

GOLDEN = Path(__file__).with_name("golden.json")
NEAREST = 50
# A similarity is at most 1. The grid is fixed, so it cannot move along with a boundary of the profile.
GRID = np.linspace(-0.1, 1.1, 1_200_001)


# --- the scoring path ---------------------------------------------------------------------------


def encode_sweep(profile):
    """The byte of every similarity on the grid, and of the numbers closest to each display boundary, where the
    rounding of the similarity to 32 bits shows."""
    bounds = np.asarray(profile["display_boundaries"])
    spacing = np.spacing(bounds.astype(np.float32)).astype(float)
    return directional.encode(profile, np.concatenate([GRID, *(bounds + step * spacing for step in np.arange(-1, 1.1, 0.25))]))


class Fixture:
    """The made-up sources of the library, scored the way the game's build scores the real ones."""

    def __init__(self, folder):
        self.sources = sources = MadeUpSources(folder)
        groups = [sources.targets[start:start + 6] for start in range(0, len(sources.targets), 6)]
        self.clues = bot_clues.BotClues(sources.signals, sources.articles, sources.glosses, sources.definitions,
                                        sources.categories, sources.compounds, groups)

    def score(self, profile):
        """The digests of one profile: the score bytes, the closest words and the presenters' hints."""
        sources = self.sources
        lookup, matrix = build.build_columns(
            profile, sources.targets, sources.signals.indices, sources.evidence.for_target, sources.channels.rows,
            lambda target, scores, evidence: self.clues.for_answer(target, scores, evidence, [7, 30]), NEAREST)
        return {"scores": digest(matrix), "nearest": digest([entry["nearest"] for entry in lookup.values()]),
                "presenterHints": digest([entry["botHints"] for entry in lookup.values()]),
                "encodeSweep": digest(encode_sweep(profile))}

    def fit(self):
        """The bytes a model fitted to made-up clues gives those clues, so the fitting code is pinned too. Only
        the clues are read: a least-squares solution differs between SciPy versions in its fifth digit."""
        sources, clues = self.sources, []
        words = sources.signals.words
        for number, target in enumerate(sources.targets[:8]):
            related = [(target, words[number + TOPICS * step], percent) for step, percent in ((1, 97), (2, 88), (3, 74))]
            others = [(target, words[number + step], percent) for step, percent in ((1, 41), (2, 22), (3, 9))]
            clues += related + others
        sample = [sources.evidence.for_target(target) for target in sources.targets]
        samples = fitting.collect_samples(sources.evidence, clues)
        model, held_out, _ = fitting.fit_with_holdout(fitting.global_scale(sample), sample, samples)
        held_out = np.floor(2 * held_out + 0.5).astype(np.uint8)
        return {"fittedClues": digest(np.r_[held_out, model.score(samples.evidence)])}


def digest(value):
    """SHA-256 of an array of bytes or of nested lists of vocabulary indices."""
    if isinstance(value, np.ndarray):
        assert value.dtype == np.uint8
        return hashlib.sha256(value.tobytes()).hexdigest()
    return hashlib.sha256(json.dumps(value).encode()).hexdigest()


def differences(got, want):
    return [name for name in sorted({*got, *want}) if got.get(name) != want.get(name)]


def altered_profiles(profile):
    """(what changed, copy of the profile) for one weight, one table value and one display boundary."""
    for what in ("weight", "table value", "display boundary"):
        changed = copy.deepcopy(profile)
        if what == "weight":  # the weights must total one, so the next weight gives what this one takes
            changed["base_weights"][0] += 0.001
            changed["base_weights"][1] -= 0.001
        elif what == "table value":
            table = changed["channel_tables"]["in-cond0.5k5"]
            table[30] = (table[30] + table[31]) / 2
        else:
            changed["display_boundaries"][100] += 0.00001
        yield what, changed


def selftest(fixture, profile, golden, folder):
    missed = []
    for what, changed in altered_profiles(profile):
        path = Path(folder) / "altered-profile.json"
        path.write_text(json.dumps(changed), encoding="utf-8")
        found = differences(fixture.score(directional.load_model(path)), golden)
        print(f"altered {what}: {'caught in ' + ', '.join(found) if found else 'NOT CAUGHT'}")
        missed += [] if found else [what]
    return missed


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--profile", type=Path, default=directional.PROFILE, help="coefficient profile to score with")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--selftest", action="store_true", help="also check that altered profiles are caught")
    group.add_argument("--write", action="store_true", help="record the digests as golden.json")
    args = parser.parse_args(argv)
    print(f"NumPy {np.__version__}, SciPy {scipy.__version__}")
    with tempfile.TemporaryDirectory() as folder:
        fixture, profile = Fixture(folder), directional.load_model(args.profile)
        levels = np.unique(encode_sweep(profile))
        skipped = levels[-1] - levels[0] + 1 - len(levels)
        print(f"encode sweep: {levels[0] / 2}% to {levels[-1] / 2}%, {len(levels)} half-point levels, {skipped} skipped")
        fitted = fixture.fit()
        got = fixture.score(profile) | fitted
        if args.write:
            GOLDEN.write_text(json.dumps(got, indent=1) + "\n", encoding="utf-8")
            print(f"wrote {GOLDEN.name}")
            return 0
        golden = json.loads(GOLDEN.read_text(encoding="utf-8"))
        wrong = differences(got, golden)
        if wrong:
            print(f"DIFFERENT from {GOLDEN.name}: {', '.join(wrong)}")
            return 1
        print(f"same as {GOLDEN.name}: {', '.join(got)}")
        if args.selftest:
            scored = {name: value for name, value in golden.items() if name not in fitted}
            return 1 if selftest(fixture, profile, scored, folder) else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
