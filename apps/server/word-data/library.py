"""Make `import word_similarity` work in these scripts without an install step.

The library is the `word-similarity` folder at the repository root. It holds the scoring algorithm and knows nothing
about the game. If it moves to its own repository, install it and delete the line that names the folder.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "word-similarity"))
