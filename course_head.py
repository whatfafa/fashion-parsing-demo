"""Trainable residual pixel classifier on top of the frozen 18-class parser."""
import torch
from torch import nn

# Keep the 18 IDs consumed by the application; supervise compatible CCP groups.
MODEL_GROUPS = [0, 1, 0, 2, 3, 4, 5, 6, 7, 8, 8, 0, 0, 0, 0, 0, 9, 10]
COURSE_SIZE = 256


class CourseHead(nn.Module):
    def __init__(self):
        super().__init__()
        self.adjust = nn.Conv2d(18, 11, kernel_size=1)
        nn.init.zeros_(self.adjust.weight)
        nn.init.zeros_(self.adjust.bias)
        self.register_buffer("groups", torch.tensor(MODEL_GROUPS))

    def forward(self, logits):
        return logits + self.adjust(logits).index_select(1, self.groups)
