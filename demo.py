"""Local inference for the fashion detection and parsing course demonstration."""
import argparse
import json
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFont, ImageOps
from torch.nn import functional as F
from torchvision.models.detection import FasterRCNN_ResNet50_FPN_Weights, fasterrcnn_resnet50_fpn
from torchvision.models.segmentation import DeepLabV3_ResNet50_Weights, deeplabv3_resnet50
from transformers import SegformerForSemanticSegmentation, SegformerImageProcessor

from course_head import COURSE_SIZE, ContextHead, load_course_head, garment_scores
from scarf_review import ScarfReview, UNRESOLVED

MODEL = "mattmdjaga/segformer_b2_clothes"
REVISION = "584abc1e1d260e23c0fc627c5217a09b2b461046"
TARGETS = {"person", "handbag", "tie", "backpack", "umbrella", "suitcase"}
# Class IDs follow the clothes checkpoint's id2label. Skin and hair stay unpainted.
COLORS = {1:"#c788ff", 3:"#ffe057", 4:"#16c4a3", 5:"#f5a623", 6:"#567dfb",
          7:"#ff5686", 8:"#59329a", 9:"#fa9288", 10:"#81d53c",
          16:"#35c9f3", 17:"#af62ec"}
PERSON_COLOR = "#14bca9"


def blend(image, labels, palette):
    pixels = np.asarray(image).copy()
    for number, color in palette.items():
        selected = labels == number
        rgb = bytes.fromhex(color[1:])
        pixels[selected] = np.rint(0.5 * pixels[selected] + 0.5 * np.array(list(rgb)))
    return Image.fromarray(pixels)


def draw_boxes(image, boxes):
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=max(12, round(min(image.size) * .029)))
    width = max(2, round(min(image.size) * .005))
    for row in sorted(boxes, key=lambda x: x["score"]):
        x, y, right, bottom = row["xyxy"]
        draw.rectangle((x, y, right, bottom), outline="#fff368", width=width)
        label = f"{row['class']} {row['score']:.2f}"
        l, t, r, b = draw.textbbox((0, 0), label, font=font)
        x = max(0, min(x, image.width - r - 5))
        y = max(0, y - b - 4)
        draw.rectangle((x, y, x+r+4, y+b+3), fill="#1c2630")
        draw.text((x+2, y), label, fill="white", font=font)
    return image


def comparison(original, baseline, overlay, present, names):
    w, h = original.size
    scale = min(1, 720 / h)
    size = (max(1, round(w*scale)), max(1, round(h*scale)))
    panel_width = max(225, size[0])
    width = panel_width * 3
    font = ImageFont.load_default(size=16)
    grid = Image.new("RGB", (width, size[1]+38), "#f6f4ee")
    draw = ImageDraw.Draw(grid)
    for i, (im, title) in enumerate(zip((original,baseline,overlay),
                ("Input","Detection + person mask","Detection + garment parsing"))):
        grid.paste(im.resize(size, Image.Resampling.LANCZOS),
                   (i*panel_width+(panel_width-size[0])//2, 34))
        draw.text((i*panel_width+8, 8), title, font=font, fill="#17232b")
    x, y = 10, 6
    legend = Image.new("RGB", (width, (len(present)+1)*29), "#f6f4ee")
    draw = ImageDraw.Draw(legend)
    for n in present:
        label = names[n]
        stride = int(draw.textlength(label, font=font))+42
        if x+stride > width:
            x, y = 10, y+28
        draw.rectangle((x,y+3,x+16,y+17), fill=COLORS[n])
        draw.text((x+22,y),label,font=font,fill="#17232b")
        x += stride
    result = Image.new("RGB", (width,grid.height+y+24), "#f6f4ee")
    result.paste(grid);result.paste(legend.crop((0,0,width,y+24)),(0,grid.height))
    return result


class FashionDemo:
    def __init__(self, device, local_model, course_weights=None, flip=False):
        self.flip = flip
        self.device = device
        self.scarf_review = ScarfReview(device)
        self.dw = FasterRCNN_ResNet50_FPN_Weights.COCO_V1
        self.sw = DeepLabV3_ResNet50_Weights.COCO_WITH_VOC_LABELS_V1
        self.detector = fasterrcnn_resnet50_fpn(weights=self.dw).to(device).eval()
        self.segmenter = deeplabv3_resnet50(weights=self.sw).to(device).eval()
        source = local_model or MODEL
        options = {} if local_model else {"revision": REVISION}
        self.processor = SegformerImageProcessor.from_pretrained(source, **options)
        self.parser = SegformerForSemanticSegmentation.from_pretrained(source, **options).to(device).eval()
        self.course_head = None
        if course_weights:
            self.course_head = load_course_head(course_weights, device)
        self.parsing_model = "pretrained"
        if self.course_head is not None:
            self.parsing_model = "ccp_course"
            if self.course_head.input_size != COURSE_SIZE:
                self.parsing_model = f"ccp_linear_{self.course_head.input_size}"
            if isinstance(self.course_head, ContextHead):
                self.parsing_model = "ccp_context" if self.course_head.use_context else "ccp_point_mlp"
        if flip:
            self.parsing_model += "_flip"
        self.names = self.parser.config.id2label

    @torch.inference_mode()
    def run(self, path, out, threshold):
        with Image.open(path) as raw:
            im = ImageOps.exif_transpose(raw).convert("RGB")
        original_size = im.size
        im.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
        shape = (im.height, im.width)
        prediction = self.detector([self.dw.transforms()(im).to(self.device)])[0]
        boxes = []
        for box, tag, score in zip(prediction["boxes"].tolist(), prediction["labels"].tolist(),
                                   prediction["scores"].tolist()):
            name = self.dw.meta["categories"][tag]
            if name in TARGETS and score >= threshold:
                boxes.append({"class":name, "score":round(score, 6), "xyxy": [round(v) for v in box]})
        base = self.segmenter(self.sw.transforms()(im).unsqueeze(0).to(self.device))["out"]
        base = F.interpolate(base, size=shape, mode="bilinear", align_corners=False).argmax(1)[0]
        person = (base == self.sw.meta["categories"].index("person")).cpu().numpy()
        size = {"height": self.course_head.input_size, "width": self.course_head.input_size} if self.course_head is not None else self.processor.size
        inp = self.processor(images=im, size=size, return_tensors="pt").to(self.device)
        logits = garment_scores(self.parser, self.course_head, inp.pixel_values, self.flip)
        labels = F.interpolate(logits, size=shape, mode="bilinear", align_corners=False).argmax(1)[0]
        labels = labels.cpu().numpy().astype("uint8")
        counts = np.bincount(labels.ravel(), minlength=len(self.names))
        present = [k for k in COLORS if counts[k]]
        baseline = draw_boxes(blend(im, person, {1: PERSON_COLOR}), boxes)
        overlay = draw_boxes(blend(im, labels, COLORS), boxes)
        dest = out/path.stem
        dest.mkdir(exist_ok=True, parents=True)
        overlay.save(dest/"overlay.jpg", quality=94)
        comparison(im, baseline, overlay, present, self.names).save(dest/"comparison.jpg", quality=94)
        Image.fromarray(person.astype("uint8")*255).save(dest/"person.png")
        Image.fromarray(labels).save(dest/"labels.png")
        report = {"file":path.name, "source_size":original_size, "working_size":im.size,
                  "threshold":threshold, "boxes":boxes, "person_pixels":int(person.sum()),
                  "total_pixels":int(labels.size), "garment_pixels":int(sum(int(counts[k]) for k in present)),
                  "garment_categories":{self.names[k]:int(counts[k]) for k in present},
                  "id2label":self.names, "parsing_model":self.parsing_model}
        if counts[17]:
            try:
                reviewed, details = self.scarf_review.apply(im, labels)
            except (OSError, RuntimeError, ValueError) as error:
                report["scarf_review_error"] = "复核模型无法加载或运行，当前显示原始预测。"
                print(f"Scarf review unavailable: {error}")
            else:
                display = blend(im, reviewed, COLORS)
                pending = reviewed == UNRESOLVED
                pixels = np.asarray(display).copy()
                y, x = np.nonzero(pending)
                hatch = (x + y) % 12 < 4
                pixels[y[hatch], x[hatch]] = [255, 192, 75]
                draw_boxes(Image.fromarray(pixels), boxes).save(dest/"reviewed.jpg", quality=94)
                Image.fromarray(reviewed).save(dest/"reviewed_labels.png")
                report["scarf_review"] = details
        (dest/"metrics.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
        print(f"{path.name}: {len(boxes)} boxes -> {dest}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input",type=Path,help="Image file or directory of images")
    parser.add_argument("--out",type=Path,default=Path("results"))
    parser.add_argument("--threshold",type=float,default=0.70)
    parser.add_argument("--device",choices=["cpu","cuda"],default="cpu")
    parser.add_argument("--clothes-model",help="Optional local checkpoint directory")
    parser.add_argument("--course-head", type=Path, help="Trained CCP residual head")
    parser.add_argument("--flip", action="store_true", help="Average aligned original and mirrored garment predictions")
    args = parser.parse_args()
    if not 0 <= args.threshold <= 1:
        parser.error("--threshold must be between 0 and 1")
    if args.device == "cuda" and not torch.cuda.is_available():
        parser.error("CUDA is unavailable")
    files = [args.input] if args.input.is_file() else sorted(
        p for p in args.input.glob("*") if p.is_file() and p.suffix.lower() in {".jpg",".jpeg",".png",".webp"})
    if not files:
        parser.error("No input images found")
    if len({p.stem.casefold() for p in files}) != len(files):
        parser.error("Use distinct image stems to keep outputs separate")
    torch.set_num_threads(min(4, torch.get_num_threads()))
    demo = FashionDemo(args.device, args.clothes_model, args.course_head, args.flip)
    for path in files:
        demo.run(path, args.out, args.threshold)


if __name__ == "__main__":
    main()
