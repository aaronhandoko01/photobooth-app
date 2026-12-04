"""gPhoto2 adapter: drives the `gphoto2` CLI through subprocess.

Why the CLI and not python-gphoto2 bindings: the CLI is what Homebrew ships and
supports on Apple Silicon, it's easy to test by hand, and a hung capture can be
killed by timeout without taking the server down with it.
"""
from __future__ import annotations

import logging
import re
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from .base import Camera, CameraError, CameraStatus, CaptureResult

log = logging.getLogger("camera.gphoto")

# macOS daemons that grab any PTP camera on plug-in and block gphoto2
# ("Could not claim the USB device"). Killing them is harmless; they respawn
# on the next plug-in, so we do it before every command.
_MACOS_PTP_DAEMONS = ("PTPCamera", "ptpcamerad")


class GPhoto2Camera(Camera):
    def __init__(
        self,
        binary: str = "gphoto2",
        capture_timeout: float = 30.0,
        retries: int = 1,
    ):
        path = shutil.which(binary)
        if not path:
            raise CameraError("not_installed", "gphoto2 not found. Run: brew install gphoto2")
        self.binary = path
        self.capture_timeout = capture_timeout
        self.retries = retries
        self._lock = threading.Lock()  # only one command may talk to the camera

    # ---------- low level ----------
    @staticmethod
    def _release_macos_ptp() -> None:
        for name in _MACOS_PTP_DAEMONS:
            subprocess.run(["killall", "-9", name], capture_output=True)

    def _run(self, args: list[str], timeout: float) -> subprocess.CompletedProcess[str]:
        self._release_macos_ptp()
        cmd = [self.binary, *args]
        log.info("run: %s", " ".join(cmd))
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired as e:
            # subprocess.run already killed the child.
            raise CameraError("timeout", f"gphoto2 timed out after {timeout:.0f}s: {' '.join(args)}") from e
        out = (proc.stdout or "") + (proc.stderr or "")
        log.debug("exit=%s output=%s", proc.returncode, out.strip())
        if proc.returncode != 0 or "*** Error" in out:
            raise CameraError(_classify(out), out.strip() or f"gphoto2 exited {proc.returncode}")
        return proc

    # ---------- public API ----------
    def detect(self) -> list[tuple[str, str]]:
        """[(model, port), ...] from `gphoto2 --auto-detect`."""
        with self._lock:
            out = self._run(["--auto-detect"], timeout=10).stdout
        cams = []
        for line in out.splitlines()[2:]:  # skip header + dashes
            m = re.match(r"^(.*?)\s{2,}(usb:\S*)\s*$", line)
            if m:
                cams.append((m.group(1).strip(), m.group(2)))
        return cams

    def status(self) -> CameraStatus:
        try:
            cams = self.detect()
        except CameraError as e:
            return CameraStatus(connected=False, message=str(e))
        if not cams:
            return CameraStatus(connected=False, message="No camera detected over USB")
        model, port = cams[0]
        return CameraStatus(connected=True, model=model, port=port, battery=self._battery())

    def _battery(self) -> str | None:
        # Best effort: config names vary per model; absent on some.
        try:
            with self._lock:
                out = self._run(["--get-config", "batterylevel"], timeout=10).stdout
        except CameraError:
            return None
        m = re.search(r"^Current:\s*(.+)$", out, re.M)
        return m.group(1).strip() if m else None

    def capture(self, dest_dir: Path, stem: str) -> CaptureResult:
        dest_dir.mkdir(parents=True, exist_ok=True)
        # %C = extension chosen by the camera (jpg / arw). RAW+JPEG yields two files.
        pattern = str(dest_dir / f"{stem}.%C")
        last_err: CameraError | None = None
        for attempt in range(self.retries + 1):
            t0 = time.monotonic()
            try:
                with self._lock:
                    self._run(
                        ["--capture-image-and-download", "--force-overwrite", "--filename", pattern],
                        timeout=self.capture_timeout,
                    )
            except CameraError as e:
                last_err = e
                log.warning("capture attempt %d failed: %s", attempt + 1, e)
                time.sleep(1.0)
                continue
            files = sorted(dest_dir.glob(f"{stem}.*"))
            jpegs = [f for f in files if f.suffix.lower() in (".jpg", ".jpeg")]
            if not jpegs:
                raise CameraError(
                    "no_jpeg",
                    f"Camera sent {[f.name for f in files] or 'nothing'} but no JPEG. "
                    "Set File Format to JPEG or RAW+JPEG.",
                )
            return CaptureResult(
                jpeg=jpegs[0],
                extra_files=[f for f in files if f not in jpegs],
                seconds=time.monotonic() - t0,
            )
        assert last_err is not None
        raise last_err

    def preview_frame(self) -> bytes:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "preview.jpg"
            with self._lock:
                self._run(["--capture-preview", "--force-overwrite", "--filename", str(target)], timeout=10)
            if not target.exists():
                raise CameraError("no_preview", "Camera returned no live-view frame")
            return target.read_bytes()


def _classify(output: str) -> str:
    o = output.lower()
    if "no camera found" in o or "could not detect" in o:
        return "not_found"
    if "could not claim" in o or "device busy" in o or "i/o in progress" in o:
        return "busy"
    if "timeout" in o:
        return "timeout"
    if "not supported" in o:
        return "unsupported"
    return "capture_failed"
