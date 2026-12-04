"""Compare Korean dictionary senses with multilingual E5 during the offline build."""

import numpy as np


def encode_glosses(definitions, model_path, tokenizer_path):
    import onnxruntime as ort
    from tokenizers import Tokenizer

    unique = {text for senses in definitions.values() for text in senses}
    texts = sorted(unique, key=lambda text: (len(text), text))
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
    tokenizer.enable_truncation(max_length=96)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 6
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model_path), sess_options=options, providers=["CPUExecutionProvider"])
    vectors = []
    for start in range(0, len(texts), 48):
        batch = tokenizer.encode_batch(["query: " + text for text in texts[start:start + 48]])
        mask = np.asarray([item.attention_mask for item in batch], dtype=np.int64)
        inputs = {"input_ids": np.asarray([item.ids for item in batch], dtype=np.int64),
                  "token_type_ids": np.asarray([item.type_ids for item in batch], dtype=np.int64),
                  "attention_mask": mask}
        hidden = session.run(None, inputs)[0]
        pooled = (hidden * mask[..., None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
        pooled /= np.linalg.norm(pooled, axis=1, keepdims=True)
        vectors.extend(pooled.astype(np.float32))
    return dict(zip(texts, vectors))


class GlossNeighbors:
    def __init__(self, definitions, indices, embeddings):
        senses = [(indices[word], embeddings[text]) for word, texts in definitions.items() for text in texts]
        self.owners = np.asarray([owner for owner, _ in senses])
        self.embeddings = np.stack([vector for _, vector in senses])
        self.size = len(indices)
        self.covered = np.bincount(self.owners, minlength=self.size) > 0

    def closest(self, index, count):
        selected = np.zeros(self.size, dtype=bool)
        if self.covered[index]:
            cosine = self.embeddings @ self.embeddings[self.owners == index].T
            best = np.full(self.size, -np.inf, dtype=np.float32)
            np.maximum.at(best, self.owners, cosine.max(axis=1))
            best[index] = -np.inf
            closest = np.argsort(-best, kind="stable")[:count]
            selected[closest] = np.isfinite(best[closest])
        return selected
