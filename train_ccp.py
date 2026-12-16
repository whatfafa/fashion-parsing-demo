"""Fit a supervised pixel classifier and compare against the frozen parser."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image
import torch
from torch.nn import functional as F
from transformers import SegformerForSemanticSegmentation, SegformerImageProcessor
from huggingface_hub import snapshot_download

from collect_ccp import DEFAULT_ROOT
from clean_ccp import GROUPS
from course_head import COURSE_SIZE, CourseHead
from demo import MODEL, REVISION

OUT = Path(__file__).resolve().parent / "training"


def dump(path, value):
    path.write_text(json.dumps(value, indent=2, allow_nan=False)+"\n", encoding="utf8")


@torch.no_grad()
def features(root, rows, digest):
    cache = root / f"logits-{REVISION[:8]}-{digest[:12]}-{COURSE_SIZE}.pt"
    if cache.exists():
        return torch.load(cache, weights_only=True)
    try:
        base = snapshot_download(MODEL, revision=REVISION, local_files_only=True)
    except FileNotFoundError:
        base = snapshot_download(MODEL, revision=REVISION)
    model = SegformerForSemanticSegmentation.from_pretrained(base).eval()
    processor = SegformerImageProcessor.from_pretrained(base)
    batches = []
    for start in range(0, len(rows), 4):
        images = []
        for row in rows[start:start+4]:
            with Image.open(root / row["image"]) as image:
                images.append(image.convert("RGB"))
        batch = processor(images=images, size={"height":COURSE_SIZE,"width":COURSE_SIZE},
                          return_tensors="pt")
        batches.append(model(**batch).logits.half())
        if start % 100 == 0:
            print("Extracting frozen features",start,"/",len(rows),flush=True)
    result = torch.cat(batches)
    tmp = cache.with_suffix(".tmp")
    torch.save(result, tmp)
    tmp.replace(cache)
    return result


def scores(matrix):
    tp = matrix.diag()
    union = matrix.sum(0) + matrix.sum(1) - tp
    iou = tp / union
    return {"pixel_accuracy": float(tp.sum()/matrix.sum()),
            "miou": float(iou[union>0].mean()), "garment_miou":float(iou[1:][union[1:]>0].mean()),
            "per_class_iou":{name:float(iou[i]) if union[i] else None for i,name in enumerate(GROUPS)},
            "confusion":matrix.tolist()}


@torch.no_grad()
def evaluate(head, x, y, indices):
    matrix = torch.zeros(121,dtype=torch.int64)
    for batch in indices.split(8):
        raw = head(x[batch].float())
        pred = head.groups[F.interpolate(raw,size=y.shape[-2:],mode="bilinear",
                                          align_corners=False).argmax(1)]
        truth = y[batch].long()
        valid = truth != 255
        matrix += torch.bincount(11*truth[valid]+pred[valid],minlength=121)
    return scores(matrix.reshape(11,11))


def train(root, out, epochs):
    torch.manual_seed(20261216)
    torch.set_num_threads(min(4,torch.get_num_threads()))
    out.mkdir(exist_ok=True,parents=True)
    manifest = root / "manifest.jsonl"
    digest = hashlib.sha256(manifest.read_bytes()).hexdigest()
    rows = [r for line in manifest.read_text().splitlines() if "mask" in (r:=json.loads(line))]
    x = features(root,rows,digest)
    targets = []
    for row in rows:
        with Image.open(root/row["mask"]) as mask:
            targets.append(np.asarray(mask.resize((COURSE_SIZE,COURSE_SIZE),Image.Resampling.NEAREST)))
    y = torch.from_numpy(np.stack(targets))
    small = F.interpolate(y[:,None].float(),size=x.shape[-2:],mode="nearest-exact")[:,0].long()
    splits = {key:torch.tensor([i for i,row in enumerate(rows) if row["split"]==key])
              for key in ("train","validation","test")}
    head = CourseHead()
    optim = torch.optim.AdamW(head.parameters(),lr=0.002,weight_decay=0.01)
    freq = torch.bincount(small[splits["train"]].flatten(),minlength=256)[:11].float()
    weights = (freq.max()/freq.clamp_min(1)).pow(0.25).clamp(max=5)
    history = []
    best = -1
    for epoch in range(1,epochs+1):
        train_idx = splits["train"][torch.randperm(len(splits["train"]))]
        losses = []
        for batch in train_idx.split(16):
            raw = x[batch].float()
            pred = head(raw)
            grouped = torch.stack([pred[:,head.groups==i].amax(1) for i in range(11)],1)
            loss = F.cross_entropy(grouped,small[batch],weight=weights,ignore_index=255)
            optim.zero_grad()
            loss.backward()
            optim.step()
            losses.append(loss.item())
        val = evaluate(head,x,y,splits["validation"])
        entry = {"epoch":epoch,"loss":float(np.mean(losses)),"validation_miou":val["miou"]}
        history.append(entry)
        print(entry,flush=True)
        if val["miou"] > best:
            best, best_epoch = val["miou"],epoch
            torch.save(head.state_dict(),out/"course_head.pt")
    head.load_state_dict(torch.load(out/"course_head.pt",weights_only=True))
    report = {"base_model":MODEL,"base_revision":REVISION,"seed":20261216,
              "size":COURSE_SIZE,"manifest_sha256":digest,"best_epoch":best_epoch,
              "num_trainable":sum(p.numel() for p in head.parameters()),
              "split_sizes":{k:len(v) for k,v in splits.items()},"history":history,
              "baseline_test":evaluate(CourseHead(),x,y,splits["test"]),
              "trained_test":evaluate(head,x,y,splits["test"])}
    dump(out/"metrics.json",report)
    print("Test mIoU before/after:",report["baseline_test"]["miou"],report["trained_test"]["miou"],flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root",type=Path,default=DEFAULT_ROOT)
    ap.add_argument("--out",type=Path,default=OUT)
    ap.add_argument("--epochs",type=int,default=8)
    args = ap.parse_args()
    if args.epochs < 1:
        ap.error("epochs must be positive")
    train(args.root,args.out,args.epochs)
