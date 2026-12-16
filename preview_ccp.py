"""Render the first three holdout IDs for the local comparison viewer."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image
import torch
from torch.nn import functional as F

from collect_ccp import DEFAULT_ROOT
from course_head import COURSE_SIZE, load_course_head
from train_ccp import OUT, features

PALETTE = np.array([[30, 38, 42], [199, 136, 255], [255, 224, 87], [22, 196, 163],
                    [245, 166, 35], [86, 125, 251], [255, 86, 134], [89, 50, 154],
                    [250, 146, 136], [53, 201, 243], [175, 98, 236]], dtype=np.uint8)


def render(root, out, compare=None):
    manifest = root / "manifest.jsonl"
    rows = [row for line in manifest.read_text().splitlines() if "mask" in (row := json.loads(line))]
    digest = hashlib.sha256(manifest.read_bytes()).hexdigest()
    report = json.loads((out / "metrics.json").read_text())
    if compare is None and (report.get("model_type", "linear") != "linear" or report["size"] != COURSE_SIZE):
        raise ValueError("Pass --compare training to keep the original course previews")
    if digest != report["manifest_sha256"]:
        raise ValueError("Split manifest differs from the training run")
    head = load_course_head(out / "course_head.pt")
    cached = features(root, rows, digest, head.input_size)
    previous = cached
    reference = None
    if compare is not None:
        if digest != json.loads((compare / "metrics.json").read_text())["manifest_sha256"]:
            raise ValueError("Comparison models must use the same split")
        reference = load_course_head(compare / "course_head.pt")
        if reference.input_size != head.input_size:
            previous = features(root, rows, digest, reference.input_size)
    folder = root / (f"{out.name}_previews" if reference is not None else "previews")
    folder.mkdir(exist_ok=True)
    ids = sorted((row["id"], i) for i, row in enumerate(rows) if row["split"] == "test")[:3]
    changes = {}
    for key, i in ids:
        row = rows[i]
        with Image.open(root / row["image"]) as im:
            photo = im.convert("RGB")
        with Image.open(root / row["mask"]) as im:
            truth = np.asarray(im.resize((COURSE_SIZE, COURSE_SIZE), Image.Resampling.NEAREST))
        height = 420
        width = round(height * photo.width / photo.height)
        canvas = Image.new("RGB", (width * 4, height))
        canvas.paste(photo.resize((width, height), Image.Resampling.LANCZOS))
        x = cached[i:i+1].float()
        maps = [truth]
        with torch.inference_mode():
            for logits in (reference(previous[i:i+1].float()) if reference is not None else x, head(x)):
                pred = F.interpolate(logits, size=truth.shape, mode="bilinear", align_corners=False)
                maps.append(head.groups[pred.argmax(1)][0].numpy())
        if reference is not None:
            valid = truth != 255
            before, after = maps[1:]
            changes[key] = {
                "fixed": int(np.count_nonzero(valid & (before != truth) & (after == truth))),
                "regressed": int(np.count_nonzero(valid & (before == truth) & (after != truth))),
            }
        for j, labels in enumerate(maps, 1):
            color = PALETTE[labels.clip(0, 10)]
            color[truth == 255] = (180, 180, 180)
            panel = Image.fromarray(color).resize((width, height), Image.Resampling.NEAREST)
            canvas.paste(panel, (j * width, 0))
        canvas.save(folder / (key + ".jpg"), quality=94)
        print(key, flush=True)
    if reference is not None:
        (folder / "changes.json").write_text(json.dumps(changes, indent=2), encoding="utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--compare", type=Path, help="Compare with a prior training output directory")
    args = parser.parse_args()
    torch.set_num_threads(4)
    render(args.root, args.out, args.compare)
