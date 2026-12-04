#!/usr/bin/env python3
"""Which cameras does macOS see right now, and which one will the booth use?

  .venv/bin/python scripts/list_cameras.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.camera.webcam import fresh_video_devices  # noqa: E402

cfg = yaml.safe_load((ROOT / "config.yaml").read_text())
wanted = cfg["camera"].get("webcam_name") or ""
choice = ROOT / "camera_choice.json"  # set by the on-screen camera picker; beats config.yaml
if choice.exists():
    wanted = json.loads(choice.read_text()).get("name", wanted)

names = fresh_video_devices()
if names is None:
    print("Could not list cameras (is pyobjc installed in .venv?)")
    sys.exit(1)
print("Cameras macOS sees:")
for n in names or ["(none)"]:
    label = "Sony A7C II" if n == "ILCE-7CM2" else n
    mark = "  <- booth uses this" if wanted and wanted.lower() in n.lower() else ""
    print(f"  - {label}{mark}")
if wanted and not any(wanted.lower() in n.lower() for n in names):
    print(f"\nThe booth wants '{wanted}' but it isn't connected.")
    if wanted == "ILCE-7CM2":
        print("Sony: camera on, USB-C plugged into the Mac, Menu -> USB Streaming / USB Connection Mode = USB Streaming.")
    print("Or pick another camera with the camera dropdown on the 'choose your frame' screen.")
    sys.exit(1)
