"""Load a coefficient profile and refuse one that cannot give a sound score."""

import json
from pathlib import Path

import numpy as np

from .associations import ASSOCIATION_CHANNELS
from .closest_sense import DEPTHS, SIGNALS
from .directional import CHANNELS

# The profile that ships with the library. Any other file of the same form works.
PROFILE = Path(__file__).resolve().parents[1] / "profile.json"
NUMBER_LISTS = ("base_weights", "knots", "steps", "display_levels", "display_boundaries")
FIELDS = ("curve", "frequency_gain", "broadcast_fraction", "base_signal_names", "base_tables", "channel_weights",
          "channel_tables", *NUMBER_LISTS)


def load_profile(path):
    """The profile as a dictionary. A missing file raises OSError, a malformed profile ValueError with the reason."""
    try:
        profile = json.loads(Path(path).read_text(encoding="utf-8"))
        problem = find_problem(profile)
    except (TypeError, ValueError, AttributeError) as error:  # not JSON, or text where a number belongs
        raise ValueError(f"profile {path}: {error}") from error
    if problem:
        raise ValueError(f"profile {path}: {problem}")
    return profile


def find_problem(profile):
    """The first rule the profile breaks, or None."""
    missing = [name for name in FIELDS if name not in profile]
    if missing:
        return f"missing {', '.join(missing)}"
    if profile["curve"] != "interpolated-display" or profile["frequency_gain"] != 0:
        return "unsupported curve"
    if (list(profile["base_signal_names"]) != list(SIGNALS)
            or not len(SIGNALS) == len(profile["base_weights"]) == len(profile["base_tables"])):
        return f"needs one weight and one table for each signal: {', '.join(SIGNALS)}"
    channels = profile["channel_weights"].keys()
    known = (*CHANNELS, *ASSOCIATION_CHANNELS)
    if channels != profile["channel_tables"].keys() or not channels <= set(known):
        return f"channel weights and tables must name the same channels, out of: {', '.join(known)}"
    tables = [*profile["base_tables"], *profile["channel_tables"].values()]
    weights = [*profile["base_weights"], *profile["channel_weights"].values()]
    lists = [np.asarray(values, float) for values in (*tables, weights, *(profile[name] for name in NUMBER_LISTS))]
    if not all(values.ndim == 1 and np.all(np.isfinite(values)) for values in lists):
        return "weights, tables, curve and display scale must be lists of numbers"
    if any(len(table) != len(DEPTHS) or np.any(np.diff(table) < 0) for table in tables):
        return f"every table needs {len(DEPTHS)} values that do not fall"
    # An association value of 0 means no evidence. It reads as depth 0 only if the table has left 0 by its next step.
    if any(table[0] < 0 or table[1] <= 0 for name, table in profile["channel_tables"].items()
           if name in ASSOCIATION_CHANNELS):
        return "an association table needs a first value of 0 or above and a second value above 0"
    if not np.isclose(sum(weights), 1) or min([*weights, *profile["steps"]]) < -1e-7:
        return "needs non-negative weights that total one and a non-decreasing curve"
    if len(profile["knots"]) != len(profile["steps"]) + 1 or np.any(np.diff(profile["knots"]) < 0):
        return "the curve needs one knot more than steps, and knots that do not fall"
    boundaries, levels = profile["display_boundaries"], profile["display_levels"]
    if len(levels) != len(boundaries) + 1 or np.any(np.diff(boundaries) < 0) or np.any(np.diff(levels) < 0):
        return "the display scale needs one level more than boundaries, and neither may fall"
    if not 0 <= levels[0] <= levels[-1] <= 99.5:
        return "display levels must lie between 0 and 99.5"
    if not 0 <= profile["broadcast_fraction"] <= 1:
        return "broadcast_fraction must lie between 0 and 1"
    return None


def verify_inputs(profile, prepared, cloze_cache=None):
    """Refuse prepared graphs or a masked-word table other than the ones the profile was made for."""
    from .sources import sha256  # not at the top: `python3 -m word_similarity.sources` would then load it twice

    pins = profile["inputs"]
    wanted = [(Path(prepared) / "graphs" / f"{name}.npz", digest) for name, digest in pins["graphs"].items()]
    if cloze_cache:
        wanted += [(Path(cloze_cache) / name, digest) for name, digest in pins["cloze"].items()]
    for path, digest in wanted:
        if not path.is_file() or sha256(path) != digest:
            raise SystemExit(f"입력 지문 불일치: {path.name}")
