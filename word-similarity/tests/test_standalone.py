"""The folder has to work on its own, so nothing in it may lead to the repository around it."""

import ast
import os
import posixpath
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

FOLDER = Path(__file__).resolve().parents[1]
PACKAGES = {"numpy", "scipy", "pyarrow", "onnxruntime", "tokenizers", "torch", "transformers"}
ALLOWED = PACKAGES | set(sys.stdlib_module_names) | {"word_similarity"}
# The folders that the surrounding repository keeps its own files in.
SURROUNDING = re.compile(r"(?<![\w-])(?:apps|packages|spec)/")
CLIMBING = re.compile(r"[\w./-]*\.\./[\w./-]*")
PARENTS = re.compile(r"\.parents\[(\d+)\]")


# Folders that are not the library's: Git's, caches, and the usual names of virtual environments. Any other folder
# counts, hidden or not, and so does every hidden file in it (`.ci.yml`).
IGNORED_FOLDERS = {".git", "__pycache__", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".cache", ".tox",
                   ".ipynb_checkpoints", ".venv", "venv", "node_modules"}
BOMS = (b"\xff\xfe\x00\x00", b"\x00\x00\xfe\xff", b"\xff\xfe", b"\xfe\xff")


def decode(data):
    """(text, note) of a file's bytes. Text is None for a binary file (a zero byte, unless a UTF-16 or UTF-32 mark says
    it is text). Text that is not UTF-8 gets a note, so that it is reported and not skipped without notice."""
    if data.startswith(BOMS):
        return data.decode("utf-32" if data.startswith(BOMS[:2]) else "utf-16"), None
    if b"\0" in data:
        return None, None
    try:
        return data.decode("utf-8-sig"), None
    except UnicodeDecodeError:
        return data.decode("utf-8", "replace"), "is text that is not UTF-8"


def own_files(folder):
    """The files of the library that are text, whatever they end with (`.sh` and `.yml` count) and whether or not their
    names start with a dot. Git's files, caches, virtual environments and binary files are not the library's."""
    for parent, folders, files in os.walk(folder):
        folders[:] = sorted(name for name in folders if name not in IGNORED_FOLDERS
                            and not Path(parent, name, "pyvenv.cfg").exists())
        yield from (Path(parent, name) for name in sorted(files) if decode(Path(parent, name).read_bytes())[0] is not None)


def imported_modules(source):
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            yield from (name.name.split(".")[0] for name in node.names)
        elif isinstance(node, ast.ImportFrom) and not node.level:
            yield node.module.split(".")[0]


def imports_pilot(text, name="pi" + "lot"):  # the name is joined here, so that this file does not name it
    """Whether source text imports the pilot: `import`, `from` (also with dots) or `importlib` and `__import__`."""
    return bool(re.search(rf"""(?:\b(?:import|from)\s+\.*|import_module\(\s*['"]\.*|__import__\(\s*['"]\.*){name}\b"""
                          rf"""|\bfrom\s+\.+\s+import\s+[^\n]*\b{name}\b""", text))


def outside_references(folder):
    """Every own file that names a folder of the surrounding repository, climbs out of this folder or imports a module
    that is not declared."""
    found = []
    for path in own_files(folder):
        name = path.relative_to(folder)
        text, note = decode(path.read_bytes())
        if note:
            found.append(f"{name} {note}")
        found += [f"{name} names {match}" for match in SURROUNDING.findall(text)]
        found += [f"{name} climbs out with {match}" for match in CLIMBING.findall(text)
                  if posixpath.normpath(posixpath.join(name.parent.as_posix(), match)).startswith("..")]
        found += [f"{name} climbs out with parents[{match}]" for match in PARENTS.findall(text)
                  if int(match) >= len(name.parts)]
        if path.suffix == ".py":
            found += [f"{name} imports {module}" for module in sorted(set(imported_modules(text)) - ALLOWED)]
    return found


class Standalone(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def write(self, name, content):
        path = self.folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content if isinstance(content, bytes) else content.encode())

    def test_nothing_leads_outside(self):
        self.assertEqual(outside_references(FOLDER), [])
        names = {path.relative_to(FOLDER).as_posix() for path in own_files(FOLDER)}
        self.assertLessEqual({"README.md", "profile.json", "word_similarity/scorer.py", "tests/test_standalone.py"}, names)

    def test_each_way_out_is_seen(self):
        up = "../"  # the names are joined here, so that this file does not lead outside itself
        for name in ("apps", "packages", "spec"):
            self.write(f"{name}.md", f"see {name}/notes")
        self.write("climb.md", f"[rules]({up}rules.md)")
        self.write("part/climb.py", f"import json\nHOME = '{up}{up}home'\nOURS = '{up}profile.json'\n")
        self.write("part/parents.py", "ROOT = here.parents[" + "2]\nOURS = here.parents[1]\n")
        self.write("part/game.py", "import json\nfrom calibration import mix\n")
        self.assertEqual(outside_references(self.folder), [
            "apps.md names apps" + "/", f"climb.md climbs out with {up}rules.md", "packages.md names packages" + "/",
            "spec.md names spec" + "/", f"part/climb.py climbs out with {up}{up}home",
            "part/game.py imports calibration", "part/parents.py climbs out with parents[2]"])

    def test_a_script_or_a_workflow_that_names_the_repository_around_is_seen(self):
        self.write("run.sh", "cd apps" + "/server && ./go\n")
        self.write("ci.yml", "paths: [packages" + "/x]\n")
        self.write("Makefile", "all:\n\tcat spec" + "/notes\n")
        self.write("data.bin", b"apps" + b"/\x00\x01")
        self.assertEqual(outside_references(self.folder), [
            "Makefile names spec" + "/", "ci.yml names packages" + "/", "run.sh names apps" + "/"])

    def test_the_library_does_not_import_the_pilot(self):
        for path in [*own_files(FOLDER / "word_similarity"), *own_files(FOLDER / "tests")]:
            self.assertFalse(imports_pilot(decode(path.read_bytes())[0]), path.name)

    def test_every_way_of_importing_the_pilot_is_seen(self):
        name = "pi" + "lot"
        for line in (f"import {name}", f"import {name}.common", f"from {name} import common", f"from ..{name} import x",
                     f"from . import {name}", f"importlib.import_module('{name}.train')",
                     f'importlib.import_module( "..{name}.train")', f"__import__('{name}')"):
            self.assertTrue(imports_pilot(line), line)
        for line in ("import json", f"{name}ing = 1", "from . import profile", f"# the {name} is elsewhere"):
            self.assertFalse(imports_pilot(line), line)

    def test_hidden_files_and_other_encodings_are_not_skipped(self):
        self.write(".ci.yml", "run: cd apps" + "/server\n")
        self.write(".github/workflows/x.yml", "paths: [spec" + "/]\n")
        self.write("latin.txt", "caf\xe9 apps".encode("latin-1") + b"/server")
        self.write("wide.md", ("see packages" + "/x").encode("utf-16"))
        self.assertEqual(outside_references(self.folder), [
            ".ci.yml names apps" + "/", "latin.txt is text that is not UTF-8", "latin.txt names apps" + "/",
            "wide.md names packages" + "/", ".github/workflows/x.yml names spec" + "/"])

    def test_files_that_are_not_the_librarys_are_not_read(self):
        binary = b"\x00\xff\xfe\x9c"
        for name in (".git/index", ".git/notes.txt", ".venv/lib/module.py", ".DS_Store", "__pycache__/module.pyc",
                     "word_similarity/__pycache__/module.pyc", "env/lib/module.py", "scores.npy"):
            self.write(name, binary)
        self.write("env/pyvenv.cfg", "home = /usr/bin")
        self.write("README.md", "only this")
        self.assertEqual([path.name for path in own_files(self.folder)], ["README.md"])
        self.assertEqual(outside_references(self.folder), [])


class Commands(unittest.TestCase):
    def test_each_command_starts_without_a_warning(self):
        for module in ("sources", "evidence", "evaluate"):
            done = subprocess.run([sys.executable, "-m", f"word_similarity.{module}", "--help"], cwd=FOLDER,
                                  capture_output=True, text=True)
            self.assertEqual((done.returncode, done.stderr), (0, ""), module)


if __name__ == "__main__":
    unittest.main()
