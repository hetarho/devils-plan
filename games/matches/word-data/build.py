"""Build the server's hint lookup from Korean fastText and MeCab-Ko-Dic."""

import csv
import gzip
import json
import math
import re
import sys
from pathlib import Path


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
MAX_WORDS = 20000
KOREAN_WORD = re.compile(r"[가-힣]{1,15}\Z")


def read_nouns(path):
    with open(path, encoding="utf-8") as source:
        return {row[0] for row in csv.reader(source) if len(row) > 4 and row[4] == "NNG"}


def read_vectors(path, nouns):
    vectors = {}
    needed = set(ANSWERS)
    with open(path, "rb") as source:
        _, dimensions = map(int, next(source).split())
        for line in source:
            if not line.endswith(b"\n"):
                break
            word, values = line.split(maxsplit=1)
            word = word.decode("utf-8", errors="replace")
            if word not in nouns or word in vectors or not KOREAN_WORD.fullmatch(word):
                continue
            if len(vectors) >= MAX_WORDS and word not in needed:
                continue
            vector = [float(value) for value in values.split()]
            if len(vector) != dimensions:
                continue
            norm = math.sqrt(sum(value * value for value in vector))
            if norm:
                vectors[word] = [value / norm for value in vector]
                needed.discard(word)
            if len(vectors) >= MAX_WORDS and not needed:
                break
    if needed:
        raise SystemExit(f"Missing answer vectors: {', '.join(sorted(needed))}")
    return vectors


def build_lookup(vectors):
    words = list(vectors)
    rows = {}
    for answer in ANSWERS:
        target = vectors[answer]
        # Compute cosine similarity once, and keep the order for automatic clues.
        neighbors = sorted((i for i, word in enumerate(words) if word != answer),
                           key=lambda i: sum(a * b for a, b in zip(vectors[words[i]], target)), reverse=True)
        scores = [100] * len(words)
        for rank, index in enumerate(neighbors, start=1):
            # Use a rounded rank-based scale with 100 reserved for the hidden word.
            scores[index] = min(99, round(100 * (1 - math.sqrt(rank / len(neighbors)))))
        rows[answer] = {"scores": "".join(chr(32 + score) for score in scores), "nearest": neighbors[:80]}
    return {"words": words, "answers": rows}


if __name__ == "__main__":
    _, vec_path, *noun_paths = sys.argv
    nouns = set.union(*(read_nouns(path) for path in noun_paths))
    lookup = build_lookup(read_vectors(vec_path, nouns))
    data = json.dumps(lookup, ensure_ascii=False, separators=(",", ":")).encode()
    Path(__file__).with_name("association.json.gz").write_bytes(gzip.compress(data, mtime=0))
