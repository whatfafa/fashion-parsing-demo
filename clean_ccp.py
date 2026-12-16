"""Validate, deduplicate and split CCP; keep a per-photo audit trail."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import random

import numpy as np
from PIL import Image
from scipy.fft import dctn
from scipy.io import loadmat

from collect_ccp import DEFAULT_ROOT, REVISION

# Align only comparable labels. For example, CCP 'skin' has no left/right
# body-part distinction. Ambiguous categories remain 255 (ignored).
GROUPS = ["other", "hat", "glasses", "upper", "skirt", "pants", "dress",
          "belt", "shoes", "bag", "scarf"]
SOURCE_GROUPS = {
    "other": "null skin hair", "hat": "hat", "glasses": "glasses sunglasses",
    "upper": "blazer blouse cape cardigan coat hoodie jacket shirt sweater sweatshirt t-shirt top vest",
    "skirt": "skirt", "pants": "jeans leggings pants shorts", "dress": "dress",
    "belt": "belt", "shoes": "boots clogs flats heels loafers pumps sandals shoes sneakers wedges",
    "bag": "bag purse", "scarf": "scarf",
}


def prepare(root):
    raw = root / "raw"
    names = loadmat(raw / "label_list.mat", simplify_cells=True)["label_list"].tolist()
    lookup = np.full(len(names), 255, np.uint8)
    for group, words in SOURCE_GROUPS.items():
        for word in words.split():
            lookup[names.index(word)] = GROUPS.index(group)
    rows, unique, hashes = [], [], {}
    mask_dir = root / "masks"
    mask_dir.mkdir(exist_ok=True)
    images = sorted((raw / "photos").glob("*.jpg"),
                    key=lambda p: (not (raw / "annotations/pixel-level" / (p.stem+".mat")).exists(), p.stem))
    for file in images:
        key = file.stem
        mask_path = raw / "annotations/pixel-level" / (key + ".mat")
        pixel = mask_path.exists()
        row = {"id": key, "image": str(file.relative_to(root).as_posix()),
               "annotation": "pixel" if pixel else "image"}
        rows.append(row)
        try:
            with Image.open(file) as im:
                im.verify()
            with Image.open(file) as im:
                im = im.convert("RGB")
                if min(im.size) < 96:
                    raise ValueError("small_image")
                width, height = im.size
                stamp = hashlib.sha256(im.tobytes()).hexdigest()
                thumb = np.asarray(im.resize((32, 32), Image.Resampling.LANCZOS)).astype(np.int16)
            mat = loadmat(mask_path if pixel else raw / "annotations/image-level" / (key+".mat"),
                          simplify_cells=True)
            labels = np.asarray(mat["groundtruth" if pixel else "tags"])
            if labels.size == 0 or labels.dtype.kind not in "iu" or labels.min()<0 or labels.max()>=len(names):
                raise ValueError("invalid_label")
            if pixel:
                if labels.shape != (height, width):
                    raise ValueError("mask_size")
                mapped = lookup[labels]
                if not np.any((mapped != 0) & (mapped != 255)):
                    raise ValueError("no_mapped_garment")
            low = dctn(thumb.mean(axis=2), norm="ortho")[:8, :8].ravel()[1:]
            phash = int.from_bytes(np.packbits(low > np.median(low)).tobytes(), "big")
            twin = hashes.get(stamp)
            if not twin:
                twin = next((k for k, h, t in unique if (phash ^ h).bit_count() <= 5
                             and np.abs(thumb-t).mean() <= 8), None)
            if twin:
                row.update(status="duplicate", duplicate_of=twin)
                continue
            hashes[stamp] = key
            unique.append((key, phash, thumb))
            row.update(status="kept", width=width, height=height, sha256_rgb=stamp)
            if pixel:
                Image.fromarray(mapped).save(mask_dir / (key+".png"))
                row["mask"] = "masks/" + key + ".png"
            else:
                row["tags"] = [names[i] for i in labels.ravel()]
                row["split"] = "image_labels_only"
        except (ValueError, OSError, KeyError) as exc:
            row.update(status="rejected", reason=str(exc))
    paired = [r for r in rows if "mask" in r]
    random.Random(20261216).shuffle(paired)
    for i, row in enumerate(paired):
        row["split"] = "train" if i < int(.8*len(paired)) else (
            "validation" if i < int(.9*len(paired)) else "test")
    manifest = root / "manifest.jsonl"
    manifest.write_bytes("".join(json.dumps(r)+"\r\n" for r in rows).encode("utf8"))
    summary = {"source_revision": REVISION, "collected": len(rows),
               "status": dict(Counter(r["status"] for r in rows)),
               "splits": dict(Counter(r["split"] for r in rows if "split" in r)),
               "manifest_sha256": hashlib.sha256(manifest.read_bytes()).hexdigest()}
    (root / "cleaning.json").write_text(json.dumps(summary,indent=2),encoding="utf8")
    print(json.dumps(summary), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    prepare(parser.parse_args().root)
