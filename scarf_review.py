"""Check each connected scarf proposal against other neckwear descriptions."""
from pathlib import Path

import numpy as np
import torch
from huggingface_hub.constants import HF_HUB_CACHE
from scipy import ndimage
from transformers import CLIPImageProcessor, CLIPModel, CLIPTokenizerFast

MODEL = "wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M"
REVISION = "a2a8c6eaa2549ad66eb7c31b85022bf58273a26c"
PROMPTS = {
    "scarf": "a fabric scarf wrapped around the neck",
    "helmet_ring": "a metal helmet ring on a space suit",
    "collar": "the collar of a jacket",
    "necklace": "a necklace",
    "tie": "a necktie",
}
SCARF, UNRESOLVED = 17, 255


class ScarfReview:
    def __init__(self, device):
        self.device = device
        self.model = None

    def load(self):
        cache = Path(HF_HUB_CACHE) / ("models--" + MODEL.replace("/", "--")) / "snapshots" / REVISION
        files = ("config.json", "model.safetensors", "tokenizer.json", "preprocessor_config.json")
        source = str(cache) if all((cache / f).is_file() for f in files) else MODEL
        options = {} if source != MODEL else {"revision": REVISION}
        model = CLIPModel.from_pretrained(source, **options).to(self.device).eval()
        self.processor = CLIPImageProcessor.from_pretrained(source, **options)
        tokenizer = CLIPTokenizerFast.from_pretrained(source, **options)
        self.tokens = tokenizer(list(PROMPTS.values()), padding=True, return_tensors="pt").to(self.device)
        self.model = model

    @torch.inference_mode()
    def apply(self, image, labels):
        reviewed = labels.copy()
        mask = labels == SCARF
        components, _ = ndimage.label(mask, structure=np.ones((3, 3)))
        regions = []
        for index, (ys, xs) in enumerate(ndimage.find_objects(components), 1):
            region = components[ys, xs] == index
            area = int(region.sum())
            record = {"pixels": area, "box": [xs.start, ys.start, xs.stop, ys.stop], "status": "needs_review"}
            if area >= 64:
                if self.model is None:
                    self.load()
                pad = round(.25 * max(ys.stop - ys.start, xs.stop - xs.start))
                crop = image.crop((max(0, xs.start-pad), max(0, ys.start-pad),
                                   min(image.width, xs.stop+pad), min(image.height, ys.stop+pad)))
                args = self.processor(crop, return_tensors="pt").to(self.device)
                scores = self.model(**self.tokens, **args).logits_per_image[0].tolist()
                record["scores"] = {k:round(v, 3) for k, v in zip(PROMPTS, scores)}
                record["best_match"] = list(PROMPTS)[int(np.argmax(scores))]
                if scores[0] >= max(scores[1:]) + 1.0:
                    record["status"] = "retained"
            if record["status"] == "needs_review":
                reviewed[ys, xs][region] = UNRESOLVED
            regions.append(record)
        return reviewed, {"proposed_pixels": int(mask.sum()),
                          "retained_pixels": int(np.count_nonzero(reviewed == SCARF)),
                          "unresolved_pixels": int(np.count_nonzero(reviewed == UNRESOLVED)),
                          "regions": regions}
