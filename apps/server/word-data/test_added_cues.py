"""python3 apps/server/word-data/test_added_cues.py — the evidence of added hint words on a small made-up corpus."""

import contextlib
import gzip
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from scipy import sparse

import added_cues
import headwords
import score_shards
from added_cues import CuesError, Vocabulary
from word_similarity import signals
from word_similarity.articles import article_terms
from word_similarity.directional import CachedCloze, KlueCloze, Postings
from word_similarity.fixture import fake_parquet

REFERENCE = ["버스", "기사", "사과", "나무", "정류장"]
ADDED = ["버스기사", "사과나", "너"]
ARTICLES = [
    "버스기사가 버스를 몬다. 너는 버스기사이다! 정류장에 사과나무와 사과가 있다",  # the second sentence has no number
    "사과나 나무. 너와 정류장",
    "아무 말도 없다",
]
ALONE, WHOLE = Vocabulary(REFERENCE, []), Vocabulary(REFERENCE, ADDED)


def lists(articles, vocabulary):
    """{word: its sentence numbers}, and the number of sentences."""
    text = added_cues.scan(articles, vocabulary)
    starts, sentences = added_cues.sentence_lists(text, len(vocabulary))
    return ({word: sentences[starts[row]:starts[row + 1]].tolist() for row, word in enumerate(vocabulary.words)},
            len(text.sentence_sizes))


class TextTest(unittest.TestCase):
    def test_an_added_word_is_found_in_its_sentences(self):
        found, _ = lists(ARTICLES, WHOLE)
        self.assertEqual({word: found[word] for word in ADDED}, {"버스기사": [0], "사과나": [2], "너": [3]})

    def test_a_reference_word_has_the_same_list_with_and_without_added_words(self):
        before, count = lists(ARTICLES, ALONE)
        after, with_added = lists(ARTICLES, WHOLE)
        self.assertEqual(before, {"버스": [0], "기사": [], "사과": [1, 2], "나무": [2], "정류장": [1, 3]})
        self.assertEqual({word: after[word] for word in REFERENCE}, before)
        self.assertEqual(count, with_added)

    def test_a_sentence_with_added_words_alone_does_not_count(self):
        text = added_cues.scan(ARTICLES, WHOLE)
        self.assertEqual((len(text.sentence_sizes), text.alone), (4, 1))
        alone = added_cues.scan(["너는 버스기사이다. 너"], WHOLE)
        self.assertEqual((len(alone.sentence_sizes), alone.alone), (0, 2))
        self.assertEqual(alone.article_words.tolist(), [5, 7])  # the article holds them all the same

    def test_the_reading_equals_the_library_s_own(self):
        with fake_parquet(ARTICLES):
            frequencies, pairs, count = signals.count_sentences(["text"], WHOLE.words, REFERENCE, len(REFERENCE))
            terms = article_terms(["text"], WHOLE.words, len(REFERENCE))
        parts = [added_cues.scan([article], WHOLE) for article in ARTICLES]  # read in parts, as the processes do
        text = added_cues.join(parts)
        starts, sentences = added_cues.sentence_lists(text, len(WHOLE))
        postings = Postings(np.split(sentences, starts[1:-1]), len(REFERENCE))
        self.assertEqual(dict(zip(WHOLE.words, postings.counts)), {word: frequencies[word] for word in WHOLE.words})
        self.assertEqual(dict(added_cues.SharedSentences(postings, WHOLE.words, REFERENCE)), pairs)
        self.assertEqual(postings.total, count)
        with tempfile.TemporaryDirectory() as folder:
            np.save(Path(folder) / "articles-offsets.npy", added_cues.offsets(text.article_sizes))
            np.save(Path(folder) / "articles-words.npy", text.article_words)
            made = added_cues.read_articles(Path(folder), len(WHOLE))
            np.testing.assert_array_equal(made.toarray(), terms.toarray())


class ShardTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.before, self.after = Path(folder.name, "before"), Path(folder.name, "after")
        self.links = sparse.csr_matrix(np.eye(len(WHOLE), len(REFERENCE), dtype=np.float32))
        for path in (self.before, self.after):
            path.mkdir()
        starts, sentences = added_cues.sentence_lists(added_cues.scan(ARTICLES, ALONE), len(ALONE))
        for shard in range(added_cues.SHARDS):
            with sqlite3.connect(self.before / f"evidence-{shard}.sqlite") as db:
                added_cues.create_shard(db)
                for row in range(shard, len(ALONE), added_cues.SHARDS):
                    own = sentences[starts[row]:starts[row + 1]]
                    added_cues.add_shard_row(db, added_cues.shard_row(row, REFERENCE[row], own, self.links[row]))

    def test_added_lists_follow_the_copied_reference_lists(self):
        made = added_cues.sentence_lists(added_cues.scan(ARTICLES, WHOLE), len(WHOLE))
        self.assertEqual(added_cues.write_shards(self.before, self.after, WHOLE, made, self.links),
                         {"words": 5, "memberships": 6})
        one, two = Postings.read(self.before, len(ALONE)), Postings.read(self.after, len(WHOLE), len(REFERENCE))
        size = one.starts[-1]
        np.testing.assert_array_equal(two.sentences[:size], one.sentences)
        np.testing.assert_array_equal(two.starts[:6], one.starts)
        self.assertEqual(two.sentences[size:].tolist(), [0, 2, 3])
        self.assertEqual(one.total, two.total)

    def test_another_text_than_the_prepared_one_is_refused(self):
        made = added_cues.sentence_lists(added_cues.scan(["버스", *ARTICLES], WHOLE), len(WHOLE))
        with self.assertRaisesRegex(CuesError, "the sentence list differs"):
            added_cues.write_shards(self.before, self.after, WHOLE, made, self.links)


def page_lines(*pages):
    return [f"({number},{space},'{title}',{redirect},0,0.5,'x'),\n".encode()
            for number, space, title, redirect in pages]


class LinkTest(unittest.TestCase):
    DUMPS = {
        "page": [b"INSERT INTO `page` VALUES\n", *page_lines(
            (1, 0, "버스", 0), (2, 0, "버스기사", 0), (3, 0, "사과_(과일)", 0), (4, 0, "나무", 1), (5, 0, "너", 1),
            (6, 4, "기사", 0), (7, 0, "아무", 0))],
        "redirect": [b"(4,0,'\xec\x82\xac\xea\xb3\xbc_(\xea\xb3\xbc\xec\x9d\xbc)','',''),\n",
                     "(5,0,'버스','',''),\n".encode()],  # 나무 -> 사과_(과일), 너 -> 버스
        "linktarget": ["(11,0,'버스'),\n".encode(), "(12,0,'버스기사'),\n".encode(), "(13,0,'사과_(과일)'),\n".encode(),
                       "(14,0,'나무'),\n".encode(), "(15,14,'버스'),\n".encode(), "(16,0,'너'),\n".encode()],
        "pagelinks": [f"({source},0,{target}),\n".encode() for source, target in (
            (1, 13), (1, 12), (1, 11), (2, 11), (2, 13), (2, 14), (2, 12), (2, 16), (3, 12), (3, 11), (5, 11), (7, 11),
            (2, 15))],
    }

    def graph(self, vocabulary):
        return added_cues.page_graph(*self.DUMPS.values(), vocabulary)

    def test_an_added_word_links_out_to_reference_words_only(self):
        made = self.graph(WHOLE)
        self.assertEqual(made.shape, (8, 5))
        # 버스기사 links to 버스 and twice to 사과, once through the redirect 나무. Its other three links count nowhere.
        np.testing.assert_allclose(made[5].toarray().ravel(), np.array([1, 0, 2, 0, 0]) / np.sqrt(3), rtol=1e-6)
        self.assertEqual(made[6:].nnz, 0)  # 너 is a redirect, which has no links of its own here

    def test_the_reference_links_do_not_see_the_added_words(self):
        before, after = self.graph(ALONE), self.graph(WHOLE)
        np.testing.assert_array_equal(after[:5].toarray(), before.toarray())
        self.assertEqual(before[0].toarray().ravel().tolist(), [0, 0, 1, 0, 0])
        whole = added_cues.extend_graph("wikilinks", after, before, WHOLE)
        np.testing.assert_array_equal(whole.toarray(), after.toarray())
        before.data[0] += 0.5
        with self.assertRaisesRegex(CuesError, "wikilinks: the links of the reference words differ"):
            added_cues.extend_graph("wikilinks", after, before, WHOLE)

    def test_dictionary_links(self):
        entries = [("버스기사", ["버스를 모는 기사. 너", "버스의 사람"], [("비슷한말", "사과나"), ("상위어", "나무")]),
                   ("정류장", ["버스기사가 버스를 세우는 곳"], [("related", "사과"), ("synonyms", "너")]),
                   ("없는말", ["버스"], [])]
        made = added_cues.dictionary_graph(entries, WHOLE).toarray()
        np.testing.assert_allclose(made[5], [1, 0.5 ** 0.5, 0, 0.8, 0], rtol=1e-6)
        np.testing.assert_allclose(made[4], [1, 0, 0.6, 0, 0], rtol=1e-6)
        self.assertEqual(np.count_nonzero(made), 5)

    def test_a_standard_dictionary_item_gives_its_noun_senses(self):
        sense = "<sense_info><definition>{}</definition><lexical_info><word>나-무02</word><type>{}</type></lexical_info>"
        item = headwords.ElementTree.fromstring(
            "<item><word_info><word>버스-기사01</word>"
            f"<pos_info><pos>명사</pos><c>{sense.format('뜻', '비슷한말')}</sense_info></c></pos_info>"
            f"<pos_info><pos>부사</pos><c>{sense.format('다른 뜻', '참고 어휘')}</sense_info></c></pos_info>"
            "</word_info></item>")
        self.assertEqual(added_cues.standard_entry(item), ("버스기사", ["뜻"], [("비슷한말", "나무")]))


class FakeTokenizer:
    """One token per syllable."""
    cls_token_id, sep_token_id, mask_token_id, unk_token_id = -1, -2, -3, 0

    def __call__(self, text, add_special_tokens):
        encode = lambda word: [0 if letter == "?" else ord(letter) for letter in word]
        return {"input_ids": encode(text) if isinstance(text, str) else [encode(word) for word in text]}


def fake_predict(rows, tokens):
    """A value for each row, mask and answer; `tokens` holds one ID, or one per answer, for each mask."""
    sums = np.array([sum(row) % 97 for row in rows], np.float32)[:, None]
    return np.stack([-(sums * (np.atleast_1d(ids) % 89) + place) / 700 for place, ids in enumerate(tokens)], axis=1)


class ClozeTest(unittest.TestCase):
    def test_answers_scored_together_get_the_rows_of_the_library(self):
        answers = ["나무", "버?", "버스", "정류장", "사과"]
        model = KlueCloze(FakeTokenizer(), fake_predict, WHOLE.words, WHOLE.reference)
        table, neutral, unwritten = added_cues.masked_rows(model, answers)
        self.assertEqual(unwritten, ["버?"])
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            np.save(folder / "cloze-lp.npy", table)
            np.save(folder / "cloze-neutral.npy", neutral)
            added_cues.write_json(folder / "cloze-answers.json", answers)
            cache = CachedCloze(folder)
            one = KlueCloze(FakeTokenizer(), lambda rows, tokens: fake_predict(rows, tokens)[..., 0], WHOLE.words, 5)
            for answer in answers:
                np.testing.assert_array_equal(cache.row(answer), one.row(answer))

    def test_the_mean_of_a_study_answer_is_rounded_as_the_study_did(self):
        values = np.random.RandomState(1).normal(-6, 3, (500, 3, 2)).astype(np.float32)
        means = added_cues.token_means(values, np.array([True, False]))
        one, two, three = values[:, :, 0].T
        np.testing.assert_array_equal(means[:, 0], ((one + two) + three) * np.float32(1 / 3))
        self.assertTrue(np.any(means[:, 0] != values[:, :, 0].mean(axis=1)))
        np.testing.assert_array_equal(means[:, 1], np.ascontiguousarray(values[:, :, 1]).mean(axis=1))


class FolderTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = root = Path(folder.name)
        (root / "table.json.gz").write_bytes(gzip.compress(json.dumps(
            {"words": REFERENCE, "answers": {"나무": {}, "사과": {}}}, ensure_ascii=False).encode()))
        (root / "answers.txt").write_text("버스 나무\n사과\n", encoding="utf-8")
        self.write_list(ADDED)
        self.write_dictionary("버스를 모는 사람")

    def write_list(self, words):
        rows = [dict.fromkeys(headwords.COLUMNS, "") | {"form": word, "status": status}
                for word, status in [("버스", "supported"), *((word, "added") for word in words)]]
        headwords.write_list(self.root / "list.tsv.gz", rows)

    def write_dictionary(self, definition):
        feat = lambda **values: [{"att": key, "val": value} for key, value in values.items()]
        entry = lambda word, pos, text, other: {
            "Lemma": {"feat": feat(writtenForm=word)}, "feat": feat(partOfSpeech=pos, semanticCategory="갈래"),
            "Sense": {"feat": feat(definition=text), "SenseRelation": {"feat": feat(type="유의어", lemma=other)}}}
        entries = [entry("버스기사", "명사", definition, "기사"), entry("너", "대명사", "듣는 이", "기사"),
                   entry("기사", "명사", "차를 모는 사람", "버스기사"), entry("사과", "명사", "나무의 열매", "나무")]
        with ZipFile(self.root / "dictionary.zip", "w") as archive:
            archive.writestr("a.json", json.dumps({"LexicalResource": {"Lexicon": {"LexicalEntry": entries}}}))

    def make(self, *more):
        names = {name: str(self.root / file) for name, file in (
            ("--work", "work"), ("--list", "list.tsv.gz"), ("--table", "table.json.gz"), ("--answers", "answers.txt"),
            ("--dictionary", "dictionary.zip"))}
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            added_cues.main(["make", *(part for pair in names.items() for part in pair), *more])
        return output.getvalue()

    def manifest(self):
        return added_cues.read_json(self.root / "work" / added_cues.MANIFEST)

    def test_the_manifest_has_the_digests_and_a_finished_stage_is_kept(self):
        self.make("--stage", "dictionary")
        first = self.manifest()
        self.assertEqual((first["list"]["added"], first["reference"]["words"], first["answers"]["count"]), (3, 5, 3))
        self.assertEqual(first["list"]["sha256"], score_shards.file_digest(self.root / "list.tsv.gz"))
        stage, source = first["stages"]["dictionary"], self.root / "dictionary.zip"
        self.assertEqual(stage["sources"]["dictionary"]["sha256"], score_shards.file_digest(source))
        made = self.root / "work" / "dictionary.json.gz"
        self.assertEqual(stage["outputs"]["dictionary.json.gz"]["sha256"], score_shards.file_digest(made))
        self.assertEqual(stage["facts"], {"reference words with a definition": 2, "added words with a definition": 1,
                                          "added words in a relation": 1})
        self.assertIn("finished before, kept", self.make("--stage", "dictionary"))
        made.write_bytes(b"cut short")
        self.assertNotIn("kept", self.make("--stage", "dictionary"))
        self.assertEqual(self.manifest(), first)
        self.write_dictionary("버스를 몰고 가는 사람")
        self.assertNotIn("kept", self.make("--stage", "dictionary"))
        self.assertNotEqual(self.manifest(), first)

    def test_the_dictionary_reads_back_as_the_library_reads_it(self):
        self.make("--stage", "dictionary")
        definitions, relations, categories = signals.read_dictionary(self.root / "dictionary.zip", WHOLE.indices)
        stored = added_cues.read_json(self.root / "work" / "dictionary.json.gz")
        read = added_cues.read_relations(stored)
        self.assertEqual((list(stored["definitions"].items()), stored["categories"]),
                         (list(definitions.items()), categories))
        self.assertEqual((read.senses, read.shared), (relations.senses, relations.shared))
        self.assertEqual(stored["definitions"]["버스기사"], ["버스를 모는 사람"])
        self.assertNotIn("너", stored["definitions"])  # the source gives nouns only, also to the reference words

    def test_another_list_needs_another_folder_and_a_stage_its_sources(self):
        self.make("--stage", "dictionary")
        with self.assertRaisesRegex(SystemExit, "needs --vectors"):
            self.make("--stage", "vectors")
        self.write_list(ADDED[:2])
        with self.assertRaisesRegex(SystemExit, "was made for another list"):
            self.make("--stage", "dictionary")
        self.write_list(["버스"])
        with self.assertRaisesRegex(SystemExit, "an added word is a reference word"):
            self.make("--stage", "dictionary")


if __name__ == "__main__":
    unittest.main()
