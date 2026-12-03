"""Build the server's hint lookup from Korean fastText and MeCab-Ko-Dic."""

import csv
import gzip
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np


ANSWERS = """
도마 접시 냄비 국자 수저 식탁 솥 가위 칫솔 수건 거울 비누
침대 의자 서랍 이불 창문 베개 가방 상자 상의 모자 바지 양말
우산 번개 안개 장갑 썰매 서리 난로 바람 장마 홍수 가뭄
붓 액자 종이 연필 스케치 도서관 책장 사전 공책 포스터 사진 일기
바퀴 철도 자전거 기차 신호등 택시 배낭 도로 등대 유람선 나침반 지도
공원 벤치 분수 놀이 연못 갈대 구름 모래 파도 항구 지붕 텐트
사과 당근 포도 상추 수박 고구마 우동 깍두기 생선 두부 떡 수프
피아노 박자 악보 음계 소리 합창 북 건반 마이크 무대 가수 음악
""".split()
KOREAN_WORD = re.compile(r"[가-힣]{1,15}\Z")


def read_nouns(paths):
    nouns = set()
    compounds = defaultdict(set)
    for path in paths:
        with open(path, encoding="utf-8") as source:
            for row in csv.reader(source):
                if len(row) < 5 or row[4] not in {"NNG", "NNP"} or not KOREAN_WORD.fullmatch(row[0]):
                    continue
                nouns.add(row[0])
                if len(row) > 11 and row[8] == "Compound":
                    for part in row[11].split("+"):
                        word, _, _ = part.partition("/")
                        compounds[row[0]].add(word)
    return nouns, compounds


def normalized(vector):
    norm = np.linalg.norm(vector)
    return vector / norm if norm else None


def read_vectors(path, nouns):
    vectors = {}
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rb") as source:
        _, dimensions = map(int, next(source).split())
        for line in source:
            word, _, values = line.partition(b" ")
            word = word.decode("utf-8", errors="replace")
            if word not in nouns or word in vectors:
                continue
            raw = np.fromstring(values.decode("ascii"), sep=" ", dtype=np.float32)
            if raw.size == dimensions:
                vector = normalized(raw)
                if vector is not None:
                    vectors[word] = vector
    return vectors


def add_compound_vectors(vectors, nouns, compounds):
    # Some standalone nouns occur in the corpus only as a part of compounds.
    sources = defaultdict(list)
    for compound, parts in compounds.items():
        if compound in vectors:
            for part in sorted(parts):
                if part in nouns and part not in vectors:
                    sources[part].append(vectors[compound])
    for word, examples in sources.items():
        vector = examples[0] if len(examples) == 1 else normalized(np.mean(examples, axis=0))
        if vector is not None:
            vectors[word] = vector


def build_lookup(vectors):
    missing = set(ANSWERS).difference(vectors)
    if missing:
        raise SystemExit(f"Missing answer vectors: {', '.join(sorted(missing))}")
    words = list(vectors)
    indices = {word: index for index, word in enumerate(words)}
    matrix = np.stack(list(vectors.values()))
    ranks = np.arange(1, len(words))
    # Use the original rank-based scale with 100 reserved for the hidden word.
    rank_scores = np.minimum(99, np.rint(100 * (1 - np.sqrt(ranks / len(ranks))))).astype(np.uint8)
    # Retain strong auto hints and clues on both sides of the 95% threshold for bots.
    nearby_count = max(80, int(np.count_nonzero(rank_scores >= 94)))
    rows = {}
    for answer in ANSWERS:
        index = indices[answer]
        distances = -(matrix @ matrix[index])
        neighbors = np.argsort(distances, kind="stable")
        neighbors = neighbors[neighbors != index]
        distances_in_order = distances[neighbors]
        score_ranks = np.searchsorted(distances_in_order, distances_in_order, side="left")
        scores = np.full(len(words), 132, dtype=np.uint8)
        scores[neighbors] = rank_scores[score_ranks] + 32
        rows[answer] = {"scores": scores.tobytes().decode("latin1"), "nearest": neighbors[:nearby_count].tolist()}
    return {"words": words, "answers": rows}


if __name__ == "__main__":
    _, vec_path, *noun_paths = sys.argv
    nouns, compounds = read_nouns(noun_paths)
    vectors = read_vectors(vec_path, nouns)
    add_compound_vectors(vectors, nouns, compounds)
    lookup = build_lookup(vectors)
    data = json.dumps(lookup, ensure_ascii=False, separators=(",", ":")).encode()
    Path(__file__).with_name("association.json.gz").write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
