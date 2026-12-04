#!/usr/bin/env python3
"""Render the themed strip frames to templates/<name>/frame.png (+ layout.json).

Designs live in frontend/src/frames/FrameArt.tsx; text comes from config.yaml → theme.
Needs the Vite dev server running (./start.sh or `cd frontend && npx vite`) and Google Chrome.
Re-run whenever you change the event name, date or theme text:
  .venv/bin/python scripts/build_frames.py
"""
from __future__ import annotations

import json
import sys
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

import yaml
from PIL import Image, ImageChops, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DEV = "http://127.0.0.1:5173"
DESIGNS = {"evergreen": ("Evergreen", 1), "manger": ("Manger", 2), "candlelight": ("Candlelight", 3), "doors": ("Wooden Doors", 4)}

# Strip geometry shared by every themed frame (2x6 in @ 300 DPI by default).
MARGIN, TOP, FOOTER, GAP = 36, 60, 322, 18


def slots_for(w: int, h: int, n: int) -> list[list[int]]:
    slot_h = (h - TOP - FOOTER - GAP * (n - 1)) // n
    return [[MARGIN, TOP + i * (slot_h + GAP), w - 2 * MARGIN, slot_h] for i in range(n)]


def main() -> int:
    cfg = yaml.safe_load((ROOT / "config.yaml").read_text())
    w, h = int(cfg["strip"]["width"]), int(cfg["strip"]["height"])
    n = int(cfg["booth"]["photo_count"])
    if (w, h) != (600, 1800):
        print("Designs are drawn for 600x1800; set strip.width/height back to 600/1800.")
        return 1
    theme = cfg.get("theme", {})
    params = {
        "title": theme.get("title", "Christmas"),
        "kicker": theme.get("kicker", "Merry"),
        "subtitle": theme.get("subtitle") or cfg.get("event_name", ""),
        "date": theme.get("date") or date.today().strftime("%-d %B %Y"),
    }
    slots = slots_for(w, h, n)
    try:
        urllib.request.urlopen(DEV, timeout=3)
    except OSError:
        print(f"Vite dev server not reachable at {DEV}. Start it first: cd frontend && npx vite")
        return 1

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
        for name, (title, order) in DESIGNS.items():
            q = urllib.parse.urlencode({**params, "design": name, "slots": json.dumps(slots)})
            page.goto(f"{DEV}/frames.html?{q}")
            page.wait_for_function("window.__frameReady === true", timeout=15000)
            out_dir = ROOT / "templates" / name
            out_dir.mkdir(parents=True, exist_ok=True)
            raw = out_dir / "frame.png"
            page.locator("#frame").screenshot(path=str(raw))

            # Punch transparent holes where photos go.
            art = Image.open(raw).convert("RGBA")
            holes = Image.new("L", art.size, 255)
            d = ImageDraw.Draw(holes)
            for x, y, sw, sh in slots:
                d.rounded_rectangle([x, y, x + sw - 1, y + sh - 1], radius=3, fill=0)
            art.putalpha(ImageChops.multiply(art.getchannel("A"), holes))
            art.save(raw, optimize=True)
            (out_dir / "layout.json").write_text(json.dumps(
                {"title": title, "order": order, "background": "#000000", "draw_footer": False, "slots": slots}, indent=2))
            print(f"✓ {name:12s} → {raw.relative_to(ROOT)}")
        browser.close()
    print(f"Text used: {params}")
    print("Restart the backend to load the new frames.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
