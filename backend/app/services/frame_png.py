"""Frame designs as PNGs with transparent photo holes (drop them anywhere under photobooth/templates/).

For each PNG we find the holes (transparent areas) and work out which layout it belongs to:
  2x6 strip (1:3) with 3 holes → A · 2x6 strip with 4 holes → B · 4x6 (2:3) with 4 holes → C
The screen draws photos into the holes, then the PNG on top, so the live preview and the final
picture use exactly the same crop. Files that don't fit are skipped and the reason is reported.
"""
from __future__ import annotations

import logging
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image

log = logging.getLogger("frames")

GRID = 300  # holes are found on a downscaled mask (longest side); good enough, the frame covers the edges
MIN_HOLE = 0.015  # ignore transparent specks smaller than 1.5% of the picture


@dataclass
class FramePng:
    file: str
    name: str
    w: int
    h: int
    layout: str | None  # "A" | "B" | "C", or None when skipped
    slots: list[dict] = field(default_factory=list)  # [{"x","y","w","h"}] in PNG pixels, reading order
    problem: str | None = None


_cache: dict[str, tuple[float, FramePng]] = {}


def scan_frames(folder: Path) -> list[FramePng]:
    if not folder.is_dir():
        return []
    out = []
    for p in sorted(folder.rglob("*.png"), key=lambda p: (p.name.lower(), str(p))):
        if p.name == "frame.png":  # old Pillow templates (templates/<name>/frame.png + layout.json)
            continue
        rel = p.relative_to(folder).as_posix()
        mtime = p.stat().st_mtime
        hit = _cache.get(rel)
        if hit and hit[0] == mtime:
            out.append(hit[1])
            continue
        try:
            f = analyse(p)
        except Exception as e:  # noqa: BLE001 — a bad file must never break the booth
            f = FramePng(p.name, _title(p), 0, 0, None, problem=f"could not read: {e}")
        f.file = rel
        if f.problem:
            log.warning("frame %s skipped: %s", rel, f.problem)
        else:
            log.info("frame %s → layout %s, %d holes", rel, f.layout, len(f.slots))
        _cache[rel] = (mtime, f)
        out.append(f)
    return out


def _title(p: Path) -> str:
    return p.stem.replace("_", " ").replace("-", " ").strip().lower()


def analyse(path: Path) -> FramePng:
    im = Image.open(path)
    W, H = im.size
    f = FramePng(path.name, _title(path), W, H, None)
    if "A" not in im.getbands() and im.mode != "P":
        f.problem = "no transparency: export the PNG with see-through photo holes"
        return f
    alpha = im.convert("RGBA").getchannel("A")
    k = GRID / max(W, H)
    gw, gh = max(1, round(W * k)), max(1, round(H * k))
    small = alpha.resize((gw, gh), Image.Resampling.BOX).load()
    seen = [[False] * gw for _ in range(gh)]
    holes = []
    for y0 in range(gh):
        for x0 in range(gw):
            if seen[y0][x0] or small[x0, y0] >= 128:
                continue
            q = deque([(x0, y0)])
            seen[y0][x0] = True
            x1 = x2 = x0
            y1 = y2 = y0
            n = 0
            while q:
                x, y = q.popleft()
                n += 1
                x1, x2, y1, y2 = min(x1, x), max(x2, x), min(y1, y), max(y2, y)
                for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                    if 0 <= nx < gw and 0 <= ny < gh and not seen[ny][nx] and small[nx, ny] < 128:
                        seen[ny][nx] = True
                        q.append((nx, ny))
            if n >= MIN_HOLE * gw * gh:
                holes.append((x1, y1, x2 + 1, y2 + 1))
    if not holes:
        f.problem = "no transparent photo holes found"
        return f
    pad = 1  # grow by one grid cell: photos slightly bigger than the hole hide under the frame
    rects = []
    for x1, y1, x2, y2 in holes:
        X1, Y1 = max(0, int((x1 - pad) / k)), max(0, int((y1 - pad) / k))
        X2, Y2 = min(W, int((x2 + pad) / k + 0.999)), min(H, int((y2 + pad) / k + 0.999))
        rects.append({"x": X1, "y": Y1, "w": X2 - X1, "h": Y2 - Y1})
    # reading order: rows top→bottom (same row if tops are within 10% of the height), then left→right
    rects.sort(key=lambda r: (round(r["y"] / (H * 0.1)), r["x"]))
    f.slots = rects
    ratio = W / H
    strip = abs(ratio - 1 / 3) < 0.04
    postcard = abs(ratio - 2 / 3) < 0.05
    n = len(rects)
    if strip and n == 3:
        f.layout = "A"
    elif strip and n == 4:
        f.layout = "B"
    elif postcard and n == 4:
        f.layout = "C"
    else:
        shape = "2x6 strip" if strip else "4x6" if postcard else f"{W}x{H} (not 2x6 or 4x6)"
        f.problem = f"{shape} with {n} holes doesn't match layout A (2x6, 3), B (2x6, 4) or C (4x6, 4)"
    return f
