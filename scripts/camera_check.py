#!/usr/bin/env python3
"""Phase 1 hardware checks.

Usage (from the photobooth/ folder, venv active):
  python scripts/camera_check.py detect          # is the camera visible?
  python scripts/camera_check.py capture         # one photo -> output/test/
  python scripts/camera_check.py burst 4         # 4 back-to-back photos, with timings
  python scripts/camera_check.py preview         # one live-view frame -> output/test/preview.jpg
  python scripts/camera_check.py mock            # same as burst 4, but with the fake camera
  python scripts/camera_check.py --source webcam burst 4   # use the Mac webcam (--index N for others)
Add -v for full gphoto2 logs.
"""
from __future__ import annotations

import argparse
import logging
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.camera import CameraError  # noqa: E402

OUT = ROOT / "output" / "test"


def get_camera(source: str, index: int):
    if source == "mock":
        from app.camera.mock import MockCamera
        return MockCamera()
    if source == "webcam":
        from app.camera.webcam import WebcamCamera
        return WebcamCamera(index=index)
    from app.camera.gphoto import GPhoto2Camera
    return GPhoto2Camera()


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["detect", "capture", "burst", "preview", "mock"])
    p.add_argument("n", nargs="?", type=int, default=4)
    p.add_argument("-v", action="store_true")
    p.add_argument("--source", choices=["gphoto2", "webcam", "mock"], default="gphoto2")
    p.add_argument("--index", type=int, default=None, help="webcam index (default: auto)")
    a = p.parse_args()
    logging.basicConfig(level=logging.DEBUG if a.v else logging.INFO, format="%(levelname)s %(name)s: %(message)s")

    try:
        cam = get_camera("mock" if a.cmd == "mock" else a.source, a.index)
        if a.cmd == "detect":
            s = cam.status()
            print(f"connected={s.connected} model={s.model} port={s.port} battery={s.battery}")
            if not s.connected:
                print(s.message)
            return 0 if s.connected else 1

        if a.cmd == "preview":
            OUT.mkdir(parents=True, exist_ok=True)
            data = cam.preview_frame()
            (OUT / "preview.jpg").write_bytes(data)
            print(f"OK live-view frame saved: {OUT / 'preview.jpg'} ({len(data) // 1024} KB)")
            return 0

        n = 1 if a.cmd == "capture" else a.n
        stamp = time.strftime("%Y%m%d-%H%M%S")
        failures = 0
        for i in range(1, n + 1):
            try:
                r = cam.capture(OUT, f"{stamp}-{i}")
                extra = f" (+{', '.join(f.name for f in r.extra_files)})" if r.extra_files else ""
                print(f"[{i}/{n}] OK {r.jpeg.name} {r.jpeg.stat().st_size // 1024} KB in {r.seconds:.1f}s{extra}")
            except CameraError as e:
                failures += 1
                print(f"[{i}/{n}] FAILED ({e.code}): {e}")
        print(f"\n{n - failures}/{n} succeeded. Files in {OUT}")
        return 0 if failures == 0 else 1
    except CameraError as e:
        print(f"ERROR ({e.code}): {e}")
        return 2


if __name__ == "__main__":
    sys.exit(main())
