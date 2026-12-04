#!/usr/bin/env python3
"""Clean + align the Hope character PNGs (from comms) for the app.

- re-attaches the left edge of `curious`/`sad`, which the sprite slicing left at the right edge of
  `excited`/`resting` (verified: matching rows and colours across the seam)
- removes stray fragments of neighbouring sprites touching the canvas edge, and faint haze
- re-centres each pose on a common 600x600 canvas with the feet on one baseline (no scaling)
Usage: .venv/bin/python scripts/prepare_hope.py <folder with neutral.png happy.png ...>
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

NAMES = ["neutral", "side", "back", "happy", "excited", "curious", "resting", "sad"]
OUT = Path(__file__).resolve().parents[1] / "frontend" / "src" / "assets" / "hope"
SIZE, BASELINE = 600, 500

# body -> (image holding its missing left strip, first column of that strip)
STITCH = {"curious": ("excited", 530), "sad": ("resting", 540)}
STRIP_OF = {v[0]: v[1] for v in STITCH.values()}

src = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
load = lambda n: np.asarray(Image.open(src / f"{n}.png").convert("RGBA")).copy()


def stitch(body: np.ndarray, donor: np.ndarray, from_col: int) -> np.ndarray:
    body = np.pad(body, ((0, 0), (64, 0), (0, 0)))   # room on the left for the strip
    strip = donor[:, from_col:].copy()
    cols = np.where((strip[..., 3] > 10).sum(0) > 0)[0]
    strip = strip[:, cols.min(): cols.max() + 1]
    left = int(np.where((body[..., 3] > 10).sum(0) > 0)[0].min())
    edge_b = body[:, left, 3].astype(int)
    best = min(range(-4, 5), key=lambda dy: np.abs(np.roll(strip[:, -1, 3].astype(int), dy) - edge_b).sum())
    strip = np.roll(strip, best, axis=0)
    x0 = left - strip.shape[1]
    region = body[:, x0:left]
    keep = strip[..., 3:4] > region[..., 3:4]
    body[:, x0:left] = np.where(keep, strip, region)
    print(f"   stitched {strip.shape[1]}px strip (dy {best:+d})")
    return body


for name in NAMES:
    rgba = load(name)
    if name in STITCH:
        donor, col = STITCH[name]
        rgba = stitch(rgba, load(donor), col)
    if name in STRIP_OF:
        rgba[:, STRIP_OF[name]:, 3] = 0            # that strip belongs to the next pose
    a = rgba[..., 3]
    a[a <= 12] = 0                                    # faint haze / stray lines
    n, labels, stats, _ = cv2.connectedComponentsWithStats((a > 0).astype(np.uint8), connectivity=8)
    main = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    h, w = a.shape
    for i in range(1, n):
        x, y, bw, bh, area = stats[i]
        touches_edge = x <= 2 or y <= 2 or x + bw >= w - 2 or y + bh >= h - 2
        thin_line = bh <= 4 and bw >= 20               # stray horizontal hairline (resting.png)
        if i != main and (touches_edge or thin_line):  # neighbour sprite cut by the sheet slicing
            a[labels == i] = 0
    mx, my, mw, mh, _ = stats[main]
    dx, dy = SIZE // 2 - (mx + mw // 2), BASELINE - (my + mh)
    out = np.zeros((SIZE, SIZE, 4), np.uint8)
    ys, xs = np.nonzero(a)
    nx, ny = xs + dx, ys + dy
    ok = (nx >= 0) & (nx < SIZE) & (ny >= 0) & (ny < SIZE)
    out[ny[ok], nx[ok]] = rgba[ys[ok], xs[ok]]
    Image.fromarray(out, "RGBA").save(OUT / f"{name}.png", optimize=True)
    print(f"{name:8s} body {mw}x{mh}  shifted ({dx:+d},{dy:+d})")
