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
        self.senses = {indices[word]: np.stack([embeddings[text] for text in texts])
                       for word, texts in definitions.items()}

    def similarities(self, index, sense=None):
        best = np.zeros(self.size, dtype=np.float32)
        if self.covered[index]:
            query = self.senses[index] if sense is None else self.senses[index][sense:sense + 1]
            cosine = self.embeddings @ query.T
            np.maximum.at(best, self.owners, cosine.max(axis=1))
        best[index] = 0
        return best

    def intended_sense(self, index, peers, category_support):
        senses = self.senses.get(index)
        if senses is None or len(senses) == 1:
            return None
        nearby = [(senses @ self.senses[peer].T).max(axis=1)
                  for peer in peers if peer != index and self.covered[peer]]
        if not nearby:
            return None
        support = np.sort(nearby, axis=0)[-3:].mean(axis=0)
        return int((support + .12 * category_support).argmax())
