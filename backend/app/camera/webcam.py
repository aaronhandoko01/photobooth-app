"""Webcam adapter (OpenCV / AVFoundation). For testing without the DSLR, as an event
backup, and as a preview source for an HDMI capture card."""
from __future__ import annotations

import json
import logging
import subprocess
import sys
import threading
import time
from pathlib import Path

import cv2

from .base import Camera, CameraError, CameraStatus, CaptureResult

log = logging.getLogger("camera.webcam")


def list_video_devices() -> list[str]:
    """Camera names in OpenCV's AVFoundation index order (OpenCV sorts devices by uniqueID;
    verified 2026-11-23 against frames from each index). Empty list if pyobjc isn't installed."""
    try:
        import AVFoundation as AVF  # pyobjc-framework-AVFoundation
    except ImportError:
        return []
    session = AVF.AVCaptureDeviceDiscoverySession.discoverySessionWithDeviceTypes_mediaType_position_(
        [AVF.AVCaptureDeviceTypeBuiltInWideAngleCamera, AVF.AVCaptureDeviceTypeExternal], AVF.AVMediaTypeVideo, 0
    )
    devices = sorted(session.devices(), key=lambda d: str(d.uniqueID()))
    return [str(d.localizedName()) for d in devices]


_LIST_CODE = """
import json, AVFoundation as A
s = A.AVCaptureDeviceDiscoverySession.discoverySessionWithDeviceTypes_mediaType_position_(
    [A.AVCaptureDeviceTypeBuiltInWideAngleCamera, A.AVCaptureDeviceTypeExternal], A.AVMediaTypeVideo, 0)
print(json.dumps([str(d.localizedName()) for d in sorted(s.devices(), key=lambda d: str(d.uniqueID()))]))
"""


def fresh_video_devices(timeout: float = 10) -> list[str] | None:
    """Camera names as macOS sees them *right now*. Runs in a fresh process because this server
    process never notices cameras plugged in after it started (AVFoundation hot-plug updates need a
    macOS run loop, which uvicorn doesn't have — observed 2026-11-23/28). None if the check failed."""
    try:
        r = subprocess.run([sys.executable, "-I", "-c", _LIST_CODE], capture_output=True, text=True, timeout=timeout)
        return json.loads(r.stdout) if r.returncode == 0 else None
    except (subprocess.TimeoutExpired, ValueError, OSError) as e:
        log.warning("camera list check failed: %s", e)
        return None


class WebcamCamera(Camera):
    def __init__(
        self,
        index: int | None = None,  # None = auto: first camera that delivers a non-black image
        name: str | None = None,  # e.g. "ILCE-7CM2": pick the camera by name (beats index; indices shift)
        width: int = 1920,
        height: int = 1080,
        mirror_preview: bool = True,
        mirror_photo: bool = False,
        warmup_frames: int = 10,
        preview_width: int = 640,
    ):
        self.index = index
        self.name = name
        self.device_name: str | None = None
        self.healthy = False  # last open/read worked
        self.req_size = (width, height)
        self.mirror_preview = mirror_preview
        self.mirror_photo = mirror_photo
        self.warmup_frames = warmup_frames
        self.preview_width = preview_width
        self._cap: cv2.VideoCapture | None = None
        self._lock = threading.Lock()
        self.actual_size: tuple[int, int] | None = None
        self.actual_index: int | None = None

    # ---------- device ----------
    # macOS camera order is not stable: an iPhone (Continuity Camera) can take index 0 and
    # deliver pure black frames while it isn't actively streaming. So we check brightness.
    BLACK_THRESHOLD = 4.0  # mean pixel value 0-255

    def _try_open(self, index: int) -> tuple[cv2.VideoCapture | None, str]:
        cap = cv2.VideoCapture(index, cv2.CAP_AVFOUNDATION)
        if not cap.isOpened():
            cap.release()
            return None, "cannot open"
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.req_size[0])
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.req_size[1])
        # Warm-up: first frames are dark while auto-exposure settles.
        got, brightness = 0, 0.0
        for _ in range(self.warmup_frames):
            ok, f = cap.read()
            if ok and f is not None:
                got += 1
                brightness = float(f.mean())
        if got == 0:
            cap.release()
            return None, "no frames (camera permission denied?)"
        if brightness < self.BLACK_THRESHOLD:
            cap.release()
            return None, f"black image (brightness {brightness:.1f}); iPhone Continuity Camera or lens covered?"
        return cap, "ok"

    def _open(self) -> cv2.VideoCapture:
        if self._cap is not None and self._cap.isOpened():
            return self._cap
        if self.name:
            names = list_video_devices()
            matches = [i for i, n in enumerate(names) if self.name.lower() in n.lower()]
            if not matches:
                raise CameraError(
                    "not_found",
                    f"Camera '{self.name}' is not connected (seen: {', '.join(names) or 'none'}). "
                    "Check the USB cable and that the camera is on and in USB Streaming mode.",
                )
            candidates = matches[:1]
        else:
            candidates = [self.index] if self.index is not None else [0, 1, 2, 3]
        problems = []
        for i in candidates:
            cap, why = self._try_open(i)
            if cap is None:
                log.info("webcam %d skipped: %s", i, why)
                problems.append(f"#{i}: {why}")
                continue
            self.actual_index = i
            names = list_video_devices()
            self.device_name = names[i] if i < len(names) else None
            self.actual_size = (int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)))
            log.info("webcam %d open at %dx%d (requested %dx%d)", i, *self.actual_size, *self.req_size)
            self._cap = cap
            self.healthy = True
            return cap
        code = "permission_denied" if all("no frames" in p for p in problems) else "not_found"
        raise CameraError(
            code,
            "No usable webcam (" + "; ".join(problems) + "). Check System Settings → Privacy & Security → Camera "
            "allows VS Code / Terminal, and that the lens isn't covered.",
        )

    def close(self) -> None:
        with self._lock:
            if self._cap is not None:
                self._cap.release()
                self._cap = None

    def _frame(self, flush: int) -> "cv2.typing.MatLike":
        cap = self._open()
        for _ in range(flush):  # drop buffered frames so the photo isn't stale
            cap.grab()
        ok, frame = cap.read()
        if not ok or frame is None:
            self.healthy = False
            self.close_unlocked()
            raise CameraError("capture_failed", "Webcam returned no frame (unplugged or in use?)")
        return frame

    def plugged_in_but_unseen(self) -> bool:
        """True when macOS has the chosen camera but this process can't use it (it was plugged in or
        reconnected after the server started). Only a server restart fixes that."""
        if not self.name or self.healthy:
            return False
        fresh = fresh_video_devices()
        return bool(fresh) and any(self.name.lower() in n.lower() for n in fresh)

    def select(self, name: str) -> None:
        """Switch to another camera by name. Takes the camera lock, so it waits for any capture to finish."""
        with self._lock:
            self.close_unlocked()
            self.name = name
            self.device_name = None
            self.actual_index = None

    def close_unlocked(self) -> None:
        if self._cap is not None:
            self._cap.release()
            self._cap = None

    # ---------- Camera API ----------
    def status(self) -> CameraStatus:
        try:
            with self._lock:
                self._open()
        except CameraError as e:
            self.healthy = False
            return CameraStatus(connected=False, message=str(e))
        w, h = self.actual_size or (0, 0)
        return CameraStatus(connected=True, model=f"{self.device_name or 'Webcam'} #{self.actual_index} ({w}x{h})", port=f"avfoundation:{self.actual_index}")

    def capture(self, dest_dir: Path, stem: str) -> CaptureResult:
        t0 = time.monotonic()
        with self._lock:
            frame = self._frame(flush=3)
        if self.mirror_photo:
            frame = cv2.flip(frame, 1)
        dest_dir.mkdir(parents=True, exist_ok=True)
        out = dest_dir / f"{stem}.jpg"
        if not cv2.imwrite(str(out), frame, [cv2.IMWRITE_JPEG_QUALITY, 95]):
            raise CameraError("capture_failed", f"Could not write {out}")
        return CaptureResult(jpeg=out, seconds=time.monotonic() - t0)

    def preview_frame(self) -> bytes:
        with self._lock:
            frame = self._frame(flush=0)
        if self.mirror_preview:
            frame = cv2.flip(frame, 1)
        h, w = frame.shape[:2]
        if w > self.preview_width:
            frame = cv2.resize(frame, (self.preview_width, int(h * self.preview_width / w)), interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 70])
        if not ok:
            raise CameraError("no_preview", "Could not encode preview frame")
        return buf.tobytes()
