"""Fake camera for development and tests. Produces labelled coloured JPEGs."""
from __future__ import annotations

import io
import itertools
import time
from pathlib import Path

from PIL import Image, ImageDraw

from .base import Camera, CameraError, CameraStatus, CaptureResult

_COLOURS = itertools.cycle([(230, 90, 90), (90, 160, 230), (110, 200, 120), (240, 190, 70)])


class MockCamera(Camera):
    def __init__(self, delay: float = 0.8, fail_every: int = 0, connected: bool = True):
        self.delay = delay            # simulated shutter + transfer time
        self.fail_every = fail_every  # >0: every Nth capture raises
        self.connected = connected    # flip to False to simulate unplugging
        self._count = 0

    def status(self) -> CameraStatus:
        if not self.connected:
            return CameraStatus(connected=False, message="Mock camera disconnected")
        return CameraStatus(connected=True, model="Mock Camera", port="mock:", battery="100%")

    def _image(self, size: tuple[int, int], label: str, quality: int) -> bytes:
        img = Image.new("RGB", size, next(_COLOURS))
        ImageDraw.Draw(img).text((size[0] // 20, size[1] // 20), label, fill="white")
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=quality)
        return buf.getvalue()

    def capture(self, dest_dir: Path, stem: str) -> CaptureResult:
        if not self.connected:
            raise CameraError("not_found", "Mock camera disconnected")
        self._count += 1
        time.sleep(self.delay)
        if self.fail_every and self._count % self.fail_every == 0:
            raise CameraError("capture_failed", f"Simulated failure on capture {self._count}")
        dest_dir.mkdir(parents=True, exist_ok=True)
        out = dest_dir / f"{stem}.jpg"
        out.write_bytes(self._image((3000, 2000), f"MOCK #{self._count}", 90))
        return CaptureResult(jpeg=out, seconds=self.delay)

    def preview_frame(self) -> bytes:
        if not self.connected:
            raise CameraError("not_found", "Mock camera disconnected")
        return self._image((640, 424), time.strftime("LIVE %H:%M:%S"), 70)
