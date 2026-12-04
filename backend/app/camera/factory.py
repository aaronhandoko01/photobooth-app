from __future__ import annotations

from typing import Any

from .base import Camera


def make_camera(cfg: dict[str, Any]) -> Camera:
    source = cfg["camera"]["source"]
    if source == "mock":
        from .mock import MockCamera
        return MockCamera()
    if source == "webcam":
        from .webcam import WebcamCamera
        idx = cfg["camera"].get("webcam_index", "auto")
        # Raw (un-mirrored) frames: the screen decides mirroring, like Keepsake does in the browser.
        name = cfg["camera"].get("webcam_name") or None
        return WebcamCamera(index=None if idx in (None, "auto") else int(idx), name=name, mirror_preview=False)
    if source == "gphoto2":
        from .gphoto import GPhoto2Camera
        return GPhoto2Camera()
    raise ValueError(f"Unknown camera.source: {source!r} (use mock | webcam | gphoto2)")
