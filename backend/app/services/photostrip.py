"""Compose photos into a vertical strip using a frame template.

templates/<name>/layout.json:
  {"title": "Classic", "background": "#ffffff", "text_color": "#111111",
   "margin": 30, "gap": 20, "footer_height": 200,
   "slots": [[x, y, w, h], ...]   # optional; computed from margin/gap/footer if absent
  }
templates/<name>/frame.png  (optional) transparent overlay drawn on top, same size as the strip.
"""
from __future__ import annotations

import io
import json
import logging
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageCms, ImageDraw, ImageFont, ImageOps

log = logging.getLogger("photostrip")

_FONT_CANDIDATES = [
    str(Path(__file__).resolve().parents[3] / "assets" / "fonts" / "Lora.ttf"),
    "/System/Library/Fonts/Supplemental/Futura.ttc",
    "/System/Library/Fonts/Helvetica.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
]


@dataclass
class Frame:
    name: str
    title: str
    background: str
    text_color: str
    slots: list[tuple[int, int, int, int]]
    footer_box: tuple[int, int, int, int]
    overlay: Path | None
    draw_footer: bool = True
    order: int = 100


def _computed_slots(w: int, h: int, n: int, margin: int, gap: int, footer: int):
    slot_h = (h - margin - footer - gap * (n - 1)) // n
    slots = [(margin, margin + i * (slot_h + gap), w - 2 * margin, slot_h) for i in range(n)]
    last_bottom = slots[-1][1] + slot_h
    return slots, (0, last_bottom, w, h - last_bottom)


def load_frames(templates_dir: Path, size: tuple[int, int], photo_count: int) -> dict[str, Frame]:
    frames: dict[str, Frame] = {}
    for d in sorted(p for p in templates_dir.iterdir() if p.is_dir()):
        if not (d / "layout.json").exists():  # e.g. templates/600 x 1800/ = PNG designs for the browser screen
            continue
        try:
            spec = json.loads((d / "layout.json").read_text())
            computed, footer_box = _computed_slots(
                *size, photo_count, spec.get("margin", 30), spec.get("gap", 20), spec.get("footer_height", 200)
            )
            slots = [tuple(s) for s in spec["slots"]] if "slots" in spec else computed
            if len(slots) != photo_count:
                raise ValueError(f"needs {photo_count} slots, has {len(slots)}")
            for x, y, sw, sh in slots:
                if x < 0 or y < 0 or x + sw > size[0] or y + sh > size[1]:
                    raise ValueError(f"slot {(x, y, sw, sh)} outside {size}")
            overlay = d / "frame.png"
            if overlay.exists():
                with Image.open(overlay) as im:
                    if im.size != size:
                        raise ValueError(f"frame.png is {im.size}, expected {size}")
            frames[d.name] = Frame(
                name=d.name,
                title=spec.get("title", d.name),
                background=spec.get("background", "#ffffff"),
                text_color=spec.get("text_color", "#111111"),
                slots=slots,  # type: ignore[arg-type]
                footer_box=footer_box,
                overlay=overlay if overlay.exists() else None,
                draw_footer=bool(spec.get("draw_footer", True)),
                order=int(spec.get("order", 100)),
            )
        except Exception as e:  # bad template must not take the booth down
            log.error("skipping frame %s: %s", d.name, e)
    return dict(sorted(frames.items(), key=lambda kv: (kv[1].order, kv[0])))


def _font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in _FONT_CANDIDATES:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def _load_photo(path: Path, target: tuple[int, int]) -> Image.Image:
    im = Image.open(path)
    im.draft("RGB", (target[0] * 2, target[1] * 2))  # fast JPEG downscale on decode
    im = ImageOps.exif_transpose(im)
    icc = im.info.get("icc_profile")
    if icc:  # e.g. Sony AdobeRGB -> sRGB so phones show correct colours
        try:
            src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            im = ImageCms.profileToProfile(im, src, ImageCms.createProfile("sRGB"), outputMode="RGB")
        except Exception:
            pass
    return ImageOps.fit(im.convert("RGB"), target, Image.Resampling.LANCZOS)


def render(frame: Frame, photos: list[Path], size: tuple[int, int], footer: str, scale: float = 1.0) -> Image.Image:
    canvas = Image.new("RGB", size, frame.background)
    for (x, y, w, h), p in zip(frame.slots, photos):
        canvas.paste(_load_photo(p, (w, h)), (x, y))
    if frame.overlay:
        with Image.open(frame.overlay) as ov:
            canvas.paste(ov.convert("RGBA"), (0, 0), ov.convert("RGBA"))
    if footer and frame.draw_footer:
        fx, fy, fw, fh = frame.footer_box
        draw = ImageDraw.Draw(canvas)
        max_w = fw - 2 * max(20, fw // 15)  # keep side padding
        font_size = max(18, min(56, fh // 3))
        while True:  # shrink until the text fits the strip width
            font = _font(font_size)
            box = draw.textbbox((0, 0), footer, font=font)
            tw, th = box[2] - box[0], box[3] - box[1]
            if tw <= max_w or font_size <= 12:
                break
            font_size -= 2
        draw.text((fx + (fw - tw) / 2, fy + (fh - th) / 2 - box[1]), footer, fill=frame.text_color, font=font)
    if scale != 1.0:
        canvas = canvas.resize((int(size[0] * scale), int(size[1] * scale)), Image.Resampling.LANCZOS)
    return canvas
