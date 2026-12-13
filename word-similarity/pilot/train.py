"""Fine-tune a Korean encoder to read a (hint, target) pair together and predict the teachers' mean score.

    python3 -m pilot.train --epochs 4 --lr 3e-5 --save model-folder --score judgements.json --scores-out scores.json

Pairs whose target is in the `test` split never train the model: they measure how it does on targets it has not seen.
A fifteenth of the other targets is held back to watch each epoch. Seeds are fixed, so runs give nearly the same figures, not the same digits: a GPU does not add numbers in a fixed order.

KLUE RoBERTa large was trained with other settings:
    python3 -m pilot.train --model klue/roberta-large --revision 28d911204e9022eda172571ca8cc61eaffd942f7 --epochs 3 --lr 2e-5"""

import argparse
import json
import time

import numpy as np

from . import common


def device():
    import torch
    for name, ready in (("cuda", torch.cuda.is_available()), ("mps", torch.backends.mps.is_available())):
        if ready:
            return name
    return "cpu"


def split_rows(targets, split, fraction):
    """Row numbers for training and for watching, plus the rng that goes on to shuffle them."""
    test = split == "test"
    rng = np.random.default_rng(3)
    names = sorted({target for target, flag in zip(targets, test) if not flag})
    watched = set(rng.choice(names, len(names) // 15, replace=False))
    watch = np.array([target in watched for target in targets]) & ~test
    train = np.flatnonzero(~test & ~watch)
    if fraction < 1:
        train = train[rng.random(len(train)) < fraction]
    return train, np.flatnonzero(watch), np.flatnonzero(test), rng


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", default=common.ENCODER)
    parser.add_argument("--revision", help=f"the commit of the model to load; the default belongs to {common.ENCODER} only")
    parser.add_argument("--pairs", default=common.PAIRS)
    parser.add_argument("--epochs", type=int, default=4)
    parser.add_argument("--lr", type=float, default=3e-5)
    parser.add_argument("--batch", type=int, default=64)
    parser.add_argument("--fraction", type=float, default=1, help="use this share of the training pairs")
    parser.add_argument("--save", help="folder for the fine-tuned weights")
    parser.add_argument("--score", help="pairs (a TSV with hint and target, or a judgements JSON) to score afterwards")
    parser.add_argument("--scores-out", help="where to write the scores of --score, by row number")
    args = parser.parse_args()
    if args.revision is None:
        if args.model != common.ENCODER:
            parser.error(f"--model {args.model} needs its own --revision (the default, {common.ENCODER_REVISION}, "
                         f"is the commit of {common.ENCODER})")
        args.revision = common.ENCODER_REVISION
    if args.score and not args.scores_out:
        parser.error("--score needs --scores-out")

    import torch
    from transformers import AutoModelForSequenceClassification, AutoTokenizer, get_linear_schedule_with_warmup

    hints, targets, split, teachers = common.read_labelled(args.pairs)
    y = teachers.mean(1) / 100
    train, watch, test, rng = split_rows(targets, split, args.fraction)
    print("train pairs", len(train))
    torch.manual_seed(1)
    where = device()
    tokenizer = AutoTokenizer.from_pretrained(args.model, revision=args.revision)
    model = AutoModelForSequenceClassification.from_pretrained(args.model, revision=args.revision, num_labels=1,
                                                               dtype=torch.float32).to(where)
    if model.config.pad_token_id is None:
        model.config.pad_token_id = tokenizer.pad_token_id

    pairs = list(zip(hints, targets))

    def encode(chosen):
        batch = tokenizer([hint for hint, _ in chosen], [target for _, target in chosen], padding=True,
                          truncation=True, max_length=32, return_tensors="pt")
        return {name: value.to(where) for name, value in batch.items() if name != "token_type_ids"}

    def predict(chosen):
        """The model's score from 0 to 1 for each (hint, target)."""
        model.eval()
        with torch.inference_mode():
            return torch.cat([torch.sigmoid(model(**encode(chosen[i:i + 512])).logits[:, 0].float()).cpu()
                              for i in range(0, len(chosen), 512)]).numpy()

    steps = args.epochs * (len(train) // args.batch)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    schedule = get_linear_schedule_with_warmup(optimizer, steps // 10, steps)
    start = time.time()
    for epoch in range(args.epochs):
        model.train()
        order = rng.permutation(train)
        for i in range(0, len(order) - args.batch + 1, args.batch):
            rows = order[i:i + args.batch]
            output = torch.sigmoid(model(**encode([pairs[i] for i in rows])).logits[:, 0])
            loss = torch.nn.functional.huber_loss(output, torch.tensor(y[rows], dtype=torch.float32, device=where),
                                                  delta=0.15)
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            schedule.step()
        watched, unseen = predict([pairs[i] for i in watch]), predict([pairs[i] for i in test])
        print(f"epoch {epoch + 1}: watched rho {common.spearman(watched, y[watch]):.3f} | "
              f"unseen targets rho {common.spearman(unseen, y[test]):.3f} MAE {100 * abs(unseen - y[test]).mean():.2f} "
              f"| {time.time() - start:.0f}s", flush=True)
    if args.score:
        scores = predict([(hint, target) for hint, target, _ in common.read_pairs(args.score)])
        with open(args.scores_out, "w", encoding="utf-8") as stream:
            json.dump({str(i): float(100 * x) for i, x in enumerate(scores)}, stream)
    if args.save:
        model.save_pretrained(args.save)
        tokenizer.save_pretrained(args.save)


if __name__ == "__main__":
    main()
