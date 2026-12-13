"""The folder has to work on its own, so nothing in it may lead to the repository around it."""

import ast
import sys
import tempfile
import unittest
from pathlib import Path

FOLDER = Path(__file__).resolve().parents[1]
PACKAGES = {"numpy", "scipy", "pyarrow", "onnxruntime", "tokenizers", "torch", "transformers"}
ALLOWED = PACKAGES | set(sys.stdlib_module_names) | {"word_similarity"}
OUTSIDE = "apps" + "/"  # joined here, so that this file does not name the path itself


def imported_modules(source):
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            yield from (name.name.split(".")[0] for name in node.names)
        elif isinstance(node, ast.ImportFrom) and not node.level:
            yield node.module.split(".")[0]


def outside_references(folder):
    """Every file that names a path of the surrounding repository or imports a module that is not declared."""
    found = []
    for path in sorted(p for p in folder.rglob("*") if p.is_file() and "__pycache__" not in p.parts):
        text = path.read_text(encoding="utf-8")
        if OUTSIDE in text:
            found.append(f"{path.relative_to(folder)} names a path in {OUTSIDE}")
        if path.suffix == ".py":
            found += [f"{path.relative_to(folder)} imports {name}"
                      for name in sorted(set(imported_modules(text)) - ALLOWED)]
    return found


class Standalone(unittest.TestCase):
    def test_nothing_leads_outside(self):
        self.assertEqual(outside_references(FOLDER), [])

    def test_the_check_sees_a_path_and_an_import(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "notes.md").write_text(f"see {OUTSIDE}server", encoding="utf-8")
            Path(folder, "game.py").write_text("import json\nfrom calibration import mix\n", encoding="utf-8")
            self.assertEqual(outside_references(Path(folder)),
                             ["game.py imports calibration", f"notes.md names a path in {OUTSIDE}"])


if __name__ == "__main__":
    unittest.main()
