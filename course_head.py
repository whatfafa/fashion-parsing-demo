"""Trainable residual pixel classifier on top of the frozen 18-class parser."""
import torch
from torch import nn
from torch.nn import functional as F

# Keep the 18 IDs consumed by the application; supervise compatible CCP groups.
MODEL_GROUPS = [0, 1, 0, 2, 3, 4, 5, 6, 7, 8, 8, 0, 0, 0, 0, 0, 9, 10]
COURSE_SIZE = 256


class CourseHead(nn.Module):
    def __init__(self):
        super().__init__()
        self.input_size = COURSE_SIZE
        self.adjust = nn.Conv2d(18, 11, kernel_size=1)
        nn.init.zeros_(self.adjust.weight)
        nn.init.zeros_(self.adjust.bias)
        self.register_buffer("groups", torch.tensor(MODEL_GROUPS))

    def forward(self, logits):
        return logits + self.adjust(logits).index_select(1, self.groups)


class ContextHead(CourseHead):
    """Fuse point scores with pooled scores from multiple spatial scales."""
    def __init__(self, use_context=True):
        super().__init__()
        self.use_context = use_context
        self.fuse = nn.Sequential(nn.Conv2d(72, 32, 1), nn.ReLU(), nn.Conv2d(32, 11, 1))
        nn.init.zeros_(self.fuse[-1].weight)
        nn.init.zeros_(self.fuse[-1].bias)

    def forward(self, logits):
        views = [logits]
        # The control repeats point scores through the same fusion network.
        for grid in (1, 4, 8):
            view = logits
            if self.use_context:
                pooled = F.adaptive_avg_pool2d(logits, grid)
                view = F.interpolate(pooled, size=logits.shape[-2:], mode="bilinear", align_corners=False)
            views.append(view)
        correction = self.adjust(logits) + self.fuse(torch.cat(views, dim=1))
        return logits + correction.index_select(1, self.groups)


def load_course_head(path, device="cpu"):
    state = torch.load(path, map_location=device, weights_only=True)
    if "model_type" in state:
        kind = state["model_type"]
        if kind not in ("linear", "context", "point_mlp"):
            raise ValueError(f"Unsupported course head: {kind}")
        head = CourseHead() if kind == "linear" else ContextHead(use_context=kind == "context")
        head.input_size = state.get("input_size", COURSE_SIZE)
        state = state["state_dict"]
    else:
        head = CourseHead()
    head.load_state_dict(state)
    return head.to(device).eval()

def merge_horizontal_flip(original, mirrored):
    """Align the flipped logits, including the parser's paired left/right IDs."""
    aligned = mirrored.flip(-1)
    order = list(range(len(MODEL_GROUPS)))
    for left, right in ((9, 10), (12, 13), (14, 15)):
        order[left], order[right] = right, left
    return (original + aligned[:, order]) * 0.5


def garment_scores(parser, head, pixels, flip=False):
    logits = parser(pixel_values=pixels).logits
    if head is not None:
        logits = head(logits)
    if flip:
        mirrored = parser(pixel_values=pixels.flip(-1)).logits
        if head is not None:
            mirrored = head(mirrored)
        logits = merge_horizontal_flip(logits, mirrored)
    return logits
