"""python3 apps/server/word-data/test_headwords.py — the headword rules on small XML in the shapes of both dictionaries."""

import contextlib
import gzip
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import headwords
import presenter_hints


def opendict(code, word, pos="명사", kind="일반어", unit="어휘"):
    """An item of 우리말샘. A phrase has no <pos>; the related word has a <word> and a <type> of its own."""
    label = f"<pos>{pos}</pos>" if pos else ""
    return f"""<item><target_code>{code}</target_code>
      <wordInfo><word><![CDATA[{word}]]></word><word_unit>{unit}</word_unit></wordInfo>
      <senseInfo><sense_no>001</sense_no>{label}<type>{kind}</type><definition><![CDATA[뜻]]></definition>
        <relation_info><word><![CDATA[다른-말001]]></word><type>방언</type></relation_info></senseInfo></item>"""


def stdict(code, word, *parts, unit="단어"):
    """An item of 표준국어대사전. Each part is a part of speech and the types of its senses."""
    body = "".join(f"<pos_info><pos>{pos}</pos><comm_pattern_info>"
                   + "".join(f"<sense_info><type>{kind}</type><definition><![CDATA[뜻]]></definition></sense_info>"
                             for kind in kinds)
                   + "</comm_pattern_info></pos_info>" for pos, *kinds in parts or [("명사", "일반어")])
    return f"""<item><target_code>{code}</target_code><word_info><word><![CDATA[{word}]]></word>
      <word_unit>{unit}</word_unit>{body}</word_info></item>"""


PHRASE_16 = "가나다라^마바사아^자차카타^파하가나"
OPENDICT = [
    opendict(11, "버스 기사", pos=None, unit="구"),
    opendict(12, "그-녀", pos="대명사"),
    opendict(13, "고속-버스"),
    opendict(14, "가는 날이 장날", pos=None, unit="속담"),
    opendict(15, "손을 떼다", pos=None, unit="관용구"),
    opendict(16, "정구지", kind="방언"),
    opendict(17, "하늘-소", kind="방언"),
    opendict(18, "하늘-소"),
    opendict(19, "달리다", pos="동사"),
    opendict(20, PHRASE_16, pos=None, unit="구"),
    opendict(21, "엑스(X)-선"),
    opendict(22, "둘-째", pos="수·관·명"),
    opendict(23, "희귀-어"),
    opendict(26, "희귀-조"),
    opendict(24, "마리", pos="의존 명사"),
    opendict(25, "가나다라^마바사아^자차카타^파하가", pos=None, unit="구"),
]
STDICT = [
    stdict(31, "버스^터미널", ("품사 없음", "일반어"), unit="구"),
    stdict(32, "고속-버스01"),
    stdict(33, "배01"),
    stdict(34, "배02", ("명사", "방언", "일반어")),
    stdict(35, "버스^기사", ("품사 없음", "일반어"), unit="구"),
    stdict(36, "당당01", ("품사 없음", "일반어")),
    stdict(37, "바다^낚시", ("품사 없음", "일반어"), unit="구"),
    stdict(38, "하늘"),
    stdict(39, "덩실", ("부사", "일반어"), ("명사", "북한어")),
]
VOCABULARY = ["하늘", "바다낚시", "희귀조"]  # 희귀조 stands at the end without a vector of its own
EVERYDAY = 2
VECTORS = [".", "그녀", "하늘", "배", "달리다", "버스기사", "정구지", "바다낚시", "버스터미널", "고속버스", "하늘소", "둘째",
           "당당", "마리", "덩실", "엑스선", "하늘", "가나다라마바사아자차카타파하가", PHRASE_16.replace("^", "")]


class HeadwordTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.root = root = Path(folder.name)
        for name, items in (("opendict", OPENDICT), ("stdict", STDICT)):
            (root / name).mkdir()
            for part, chunk in enumerate((items[:4], items[4:])):
                (root / name / f"{part}.xml").write_text(
                    f'<?xml version="1.0" encoding="UTF-8"?><channel>{"".join(chunk)}</channel>', encoding="utf-8")
        (root / "table.json.gz").write_bytes(gzip.compress(json.dumps({"words": VOCABULARY, "answers": {}}).encode()))
        (root / "vectors.gz").write_bytes(gzip.compress(
            "\n".join([f"{len(VECTORS)} 2", *(f"{word} 0.1 0.2" for word in VECTORS)]).encode()))
        cls.output = cls.build("list.tsv.gz")
        header, *lines = gzip.decompress((root / "list.tsv.gz").read_bytes()).decode().splitlines()
        cls.header = header
        cls.order = [line.split("\t")[0] for line in lines]
        cls.rows = {line.split("\t")[0]: dict(zip(header.split("\t"), line.split("\t"))) for line in lines}

    @classmethod
    def build(cls, out):
        root, output = cls.root, io.StringIO()
        with mock.patch.object(presenter_hints, "EVERYDAY_RANK", EVERYDAY), contextlib.redirect_stdout(output):
            headwords.main(["build", "--opendict", str(root / "opendict"), "--stdict", str(root / "stdict"),
                            "--vectors", str(root / "vectors.gz"), "--table", str(root / "table.json.gz"),
                            "--out", str(root / out)])
        return output.getvalue()

    def left(self, reason):
        return next(line for line in self.output.splitlines() if line.startswith(f"left out, {reason}"))

    def test_rows_are_the_admitted_forms_in_vector_order(self):
        self.assertEqual(self.header.split("\t"), list(headwords.COLUMNS))
        self.assertEqual(self.order, ["그녀", "배", "버스기사", "바다낚시", "버스터미널", "고속버스", "하늘소", "둘째",
                                      "가나다라마바사아자차카타파하가"])

    def test_a_space_or_caret_is_typed_as_a_space_and_a_hyphen_is_not(self):
        self.assertEqual(self.rows["버스기사"]["spaced"], "버스 기사")
        self.assertEqual(self.rows["버스터미널"]["spaced"], "버스 터미널")
        self.assertEqual(self.rows["그녀"]["spaced"], "")
        self.assertEqual(self.rows["고속버스"]["spaced"], "")

    def test_breaks_of_different_headwords_stay_apart(self):
        found = headwords.Headwords()
        for code, word in ((1, "가나 다라마"), (2, "가나다^라마")):
            found.add(headwords.Entry("opendict", code, word, "구", [("", "일반어")]))
        with mock.patch.object(presenter_hints, "EVERYDAY_RANK", EVERYDAY):
            row, = headwords.list_rows(found, VOCABULARY, {"하늘": 0, "바다낚시": 1, "가나다라마": 2})
        self.assertEqual(row["spaced"], "가나 다라마|가나다 라마")

    def test_entries_of_one_form_share_a_row(self):
        self.assertEqual(self.rows["배"]["sources"], "stdict:33 stdict:34")
        self.assertEqual(self.rows["고속버스"]["sources"], "opendict:13 stdict:32")
        self.assertEqual(self.rows["버스기사"]["sources"], "opendict:11 stdict:35")

    def test_one_general_sense_is_enough_and_only_its_entry_is_listed(self):
        self.assertEqual(self.rows["하늘소"]["sources"], "opendict:18")
        self.assertIn(": 2: 정구지, 덩실", self.left(headwords.REGISTER))  # the noun sense of 덩실 is North Korean

    def test_mixed_labels_count_by_their_noun_part(self):
        self.assertEqual(self.rows["둘째"]["pos"], "명사 수사")
        self.assertEqual(self.rows["버스기사"]["pos"], "구")

    def test_left_out_words_have_one_reason_each(self):
        self.assertIn(": 2: 가는 날이 장날, 손을 떼다", self.left(headwords.UNIT))
        self.assertIn(": 3: 달리다, 당당, 마리", self.left(headwords.OTHER_POS))
        self.assertIn(": 2: 가나다라^마바사아^자차카타^파하가나, 엑스(X)-선", self.left(headwords.SHAPE))
        self.assertIn(": 1: 희귀어", self.left(headwords.VECTOR))
        self.assertIn("distinct game forms: 21,", self.output)  # 8 added, 3 supported and the 10 above

    def test_a_supported_word_is_listed_only_for_its_spaced_form(self):
        self.assertEqual((self.rows["바다낚시"]["status"], self.rows["바다낚시"]["spaced"]), ("supported", "바다 낚시"))
        self.assertNotIn("하늘", self.rows)
        self.assertEqual({row["status"] for form, row in self.rows.items() if form != "바다낚시"}, {"added"})

    def test_everyday_is_before_the_last_everyday_word_of_the_vocabulary(self):
        self.assertEqual((self.rows["버스기사"]["place"], self.rows["버스기사"]["everyday"]), ("5", "1"))
        self.assertEqual((self.rows["버스터미널"]["place"], self.rows["버스터미널"]["everyday"]), ("8", "0"))

    def test_the_same_inputs_write_the_same_bytes(self):
        self.build("again.tsv.gz")
        self.assertEqual((self.root / "again.tsv.gz").read_bytes(), (self.root / "list.tsv.gz").read_bytes())

    def test_a_vocabulary_in_another_order_is_refused(self):
        with self.assertRaises(headwords.HeadwordError):
            headwords.everyday_limit(["바다낚시", "하늘"], {"하늘": 0, "바다낚시": 1})

    def test_a_vocabulary_word_without_its_own_vector_may_only_follow_the_everyday_words(self):
        places = {"하늘": 0, "바다낚시": 1}
        with mock.patch.object(presenter_hints, "EVERYDAY_RANK", 2):
            self.assertEqual(headwords.everyday_limit(VOCABULARY, places), 1)
            with self.assertRaises(headwords.HeadwordError):
                headwords.everyday_limit(["하늘", "희귀조", "바다낚시"], places)


if __name__ == "__main__":
    unittest.main()
