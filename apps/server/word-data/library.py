"""Make `import word_similarity` work in these scripts without an install step.

The library is the `word-similarity` folder at the repository root. It holds the scoring algorithm and knows nothing
about the game. It is not an installable package: if it moves to its own repository, name its new folder here.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "word-similarity"))
