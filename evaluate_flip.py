"""Paired evaluation of horizontal-flip inference for the existing 512 CCP model."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch.nn import functional as F
from transformers import SegformerForSemanticSegmentation, SegformerImageProcessor
from huggingface_hub import snapshot_download

from collect_ccp import DEFAULT_ROOT
from course_head import COURSE_SIZE, garment_scores, load_course_head, merge_horizontal_flip
from demo import MODEL, REVISION
from preview_ccp import PALETTE
from train_ccp import OUT, dump, scores


def preview(folder, key, image, truth, before, after):
    width = round(420 * image.width / image.height)
    size = (width, 420)
    canvas = Image.new("RGB", (width * 4, 420))
    canvas.paste(image.resize(size, Image.Resampling.LANCZOS))
    for column, labels in enumerate((truth, before, after), 1):
        pixels = PALETTE[labels.clip(0, 10)]
        pixels[truth == 255] = (180, 180, 180)
        canvas.paste(Image.fromarray(pixels).resize(size, Image.Resampling.NEAREST), (column * width, 0))
    canvas.save(folder / (key + ".jpg"), quality=94)


@torch.inference_mode()
def evaluate(rows, root, model, processor, head, folder=None):
    pairs = []
    changes = {}
    for start in range(0, len(rows), 4):
        batch = rows[start:start+4]
        photos = []
        for row in batch:
            with Image.open(root / row["image"]) as image:
                photos.append(image.convert("RGB"))
        pixels = processor(images=photos, size={"width": head.input_size, "height": head.input_size},
                           return_tensors="pt").pixel_values
        raw = garment_scores(model, head, pixels)
        mirrored = garment_scores(model, head, pixels.flip(-1))
        predictions = []
        for logits in (raw, merge_horizontal_flip(raw, mirrored)):
            resized = F.interpolate(logits, size=(COURSE_SIZE, COURSE_SIZE), mode="bilinear", align_corners=False)
            predictions.append(head.groups[resized.argmax(1)].numpy())
        for i, row in enumerate(batch):
            with Image.open(root / row["mask"]) as mask:
                truth = np.asarray(mask.resize((COURSE_SIZE, COURSE_SIZE), Image.Resampling.NEAREST)).astype(int)
            before, after = (pred[i] for pred in predictions)
            valid = truth != 255
            pairs.append([np.bincount(11*truth[valid]+pred[valid], minlength=121).reshape(11, 11)
                          for pred in (before, after)])
            if folder is not None and start+i < 3:
                preview(folder, row["id"], photos[i], truth, before, after)
                changes[row["id"]] = {"fixed":int((valid & (before!=truth) & (after==truth)).sum()),
                                      "regressed":int((valid & (before==truth) & (after!=truth)).sum())}
    if folder is not None:
        dump(folder / "changes.json", changes)
    return np.asarray(pairs)


def summarize(pairs):
    return {name: scores(torch.from_numpy(matrix)) for name, matrix in
            zip(("single", "flip"), pairs.sum(axis=0))}


def paired_interval(pairs):
    # Resample whole photos; each draw uses identical photos for both methods.
    rng = np.random.default_rng(20261216)
    deltas = []
    for _ in range(2000):
        matrix = pairs[rng.integers(len(pairs), size=len(pairs))].sum(axis=0)
        tp = matrix.diagonal(axis1=1, axis2=2)
        union = matrix.sum(axis=1) + matrix.sum(axis=2) - tp
        iou = np.divide(tp, union, out=np.full(tp.shape, np.nan), where=union>0)
        single, flip = np.nanmean(iou, axis=1)
        deltas.append((flip-single)*100)
    return np.percentile(deltas, [2.5,97.5]).tolist()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    args = ap.parse_args()
    torch.set_num_threads(min(4, torch.get_num_threads()))
    weights = OUT / "linear_512" / "course_head.pt"
    training = json.loads(weights.with_name("metrics.json").read_text())
    manifest = args.root / "manifest.jsonl"
    digest = hashlib.sha256(manifest.read_bytes()).hexdigest()
    if digest != training["manifest_sha256"]:
        raise ValueError("Manifest differs from the original training run")
    rows = [json.loads(line) for line in manifest.read_text().splitlines()]
    try:
        base = snapshot_download(MODEL, revision=REVISION, local_files_only=True)
    except FileNotFoundError:
        base = snapshot_download(MODEL, revision=REVISION)
    model = SegformerForSemanticSegmentation.from_pretrained(base).eval()
    processor = SegformerImageProcessor.from_pretrained(base)
    head = load_course_head(weights)
    report = {"manifest_sha256": digest, "weights_sha256":hashlib.sha256(weights.read_bytes()).hexdigest(),
              "base_revision":REVISION, "size":head.input_size, "evaluation_size":COURSE_SIZE}
    for split in ("validation", "test"):
        samples = sorted((r for r in rows if r.get("split")==split), key=lambda r:r["id"])
        folder = None
        if split == "test":
            folder = args.root / "flip_512_previews"
            folder.mkdir(exist_ok=True)
        pairs = evaluate(samples,args.root,model,processor,head,folder)
        summary = summarize(pairs)
        report[split] = {"images":len(samples), **summary}
        if split == "validation":
            report["selected_by_validation"] = summary["flip"]["miou"] > summary["single"]["miou"]
        else:
            report["paired_test_delta_95pct_pp"] = paired_interval(pairs)
        print(split, len(samples), summary["single"]["miou"], summary["flip"]["miou"],flush=True)
    dump(OUT / "flip_512.json", report)


if __name__ == "__main__":
    main()
