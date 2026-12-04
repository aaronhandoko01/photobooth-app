"""Camera adapter interface. Everything camera-specific lives behind this."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path


class CameraError(Exception):
    """Raised for any camera failure. `code` is a short machine-readable reason."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code  # e.g. not_found, busy, timeout, capture_failed, no_jpeg


@dataclass
class CameraStatus:
    connected: bool
    model: str | None = None
    port: str | None = None
    battery: str | None = None  # raw string from the camera, if it reports one
    message: str = ""


@dataclass
class CaptureResult:
    jpeg: Path                      # the file the photobooth uses
    extra_files: list[Path] = field(default_factory=list)  # e.g. .ARW if RAW+JPEG
    seconds: float = 0.0


class Camera(ABC):
    @abstractmethod
    def status(self) -> CameraStatus: ...

    @abstractmethod
    def capture(self, dest_dir: Path, stem: str) -> CaptureResult:
        """Fire the shutter, wait for the transfer, save to dest_dir/<stem>.jpg."""

    @abstractmethod
    def preview_frame(self) -> bytes:
        """Return one low-res live-view JPEG. Raise CameraError if unsupported."""
