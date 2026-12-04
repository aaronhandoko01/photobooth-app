"""Photobooth sessions: capture slots, retakes, strip generation, Drive upload.

Each session lives in output/sessions/<id>/ with a session.json written after every
change, so a browser refresh or backend restart doesn't lose anything. Originals
are never overwritten: a retake of photo 2 creates photo-2-2.jpg next to photo-2-1.jpg.
"""
from __future__ import annotations

import logging
import secrets
import shutil
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from PIL import Image, ImageOps
from pydantic import BaseModel

from ..camera import Camera, CameraError
from . import photostrip

log = logging.getLogger("session")

DriveStatus = Literal["off", "uploading", "done", "failed"]


class Session(BaseModel):
    id: str
    share_id: str
    created: float
    photos: list[str | None]           # current file per slot
    history: list[str] = []            # every file ever captured (never deleted)
    frame: str | None = None
    strip: str | None = None
    drive_status: DriveStatus = "off"
    drive_url: str | None = None
    drive_error: str | None = None
    cancelled: bool = False


class BusyError(Exception):
    pass


class SessionManager:
    def __init__(self, cfg: dict[str, Any], camera: Camera, root: Path, templates: Path, sharer=None):
        self.cfg = cfg
        self.camera = camera
        self.dir = root / "sessions"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.templates = templates
        self.sharer = sharer
        self.n = int(cfg["booth"]["photo_count"])
        self.size = (int(cfg["strip"]["width"]), int(cfg["strip"]["height"]))
        self._capture_lock = threading.Lock()
        self._io_lock = threading.Lock()
        self.frames = photostrip.load_frames(templates, self.size, self.n)
        log.info("frames loaded: %s", list(self.frames))

    # ---------- persistence ----------
    def path(self, sid: str) -> Path:
        if not sid.replace("-", "").replace("_", "").isalnum():
            raise KeyError(sid)
        return self.dir / sid

    def save(self, s: Session) -> None:
        with self._io_lock:
            tmp = self.path(s.id) / "session.json.tmp"
            tmp.write_text(s.model_dump_json(indent=2))
            tmp.replace(self.path(s.id) / "session.json")  # atomic

    def get(self, sid: str) -> Session:
        f = self.path(sid) / "session.json"
        if not f.exists():
            raise KeyError(sid)
        return Session.model_validate_json(f.read_text())

    def by_share_id(self, share_id: str) -> Session | None:
        for f in self.dir.glob("*/session.json"):
            s = Session.model_validate_json(f.read_text())
            if secrets.compare_digest(s.share_id, share_id):
                return s
        return None

    # ---------- lifecycle ----------
    def start(self, poses: int | None = None) -> Session:
        free_gb = shutil.disk_usage(self.dir).free / 1e9
        if free_gb < float(self.cfg["booth"].get("min_free_gb", 2)):
            raise CameraError("disk_full", f"Only {free_gb:.1f} GB free on the Mac. Free up space first.")
        sid = datetime.now().strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(3)
        self.path(sid).mkdir(parents=True)
        n = self.n if poses is None else poses
        if not 1 <= n <= 8:
            raise ValueError("poses must be 1..8")
        s = Session(id=sid, share_id=secrets.token_urlsafe(16), created=time.time(), photos=[None] * n)
        self.save(s)
        log.info("session %s started", sid)
        return s

    def cancel(self, sid: str) -> Session:
        s = self.get(sid)
        s.cancelled = True  # files are kept on disk
        self.save(s)
        return s

    def capture(self, sid: str, slot: int) -> Session:
        if not self._capture_lock.acquire(blocking=False):
            raise BusyError("A capture is already in progress")
        try:
            s = self.get(sid)
            if not 0 <= slot < len(s.photos):
                raise ValueError(f"slot must be 0..{len(s.photos) - 1}")
            d = self.path(sid)
            take = 1 + sum(1 for h in s.history if h.startswith(f"photo-{slot + 1}-"))
            stem = f"photo-{slot + 1}-{take}"
            res = self.camera.capture(d, stem)
            s.history.append(res.jpeg.name)
            s.history.extend(f.name for f in res.extra_files)
            s.photos[slot] = res.jpeg.name
            s.strip = None  # strip is stale after a retake
            s.drive_status, s.drive_url, s.drive_error = "off", None, None
            self.save(s)  # persist before anything else can fail
            self._thumb(res.jpeg)
            log.info("session %s slot %d -> %s (%.1fs)", sid, slot, res.jpeg.name, res.seconds)
            return s
        finally:
            self._capture_lock.release()

    @staticmethod
    def thumb_path(photo: Path) -> Path:
        return photo.with_name(f"thumb-{photo.stem}.jpg")

    def _thumb(self, photo: Path) -> None:
        try:
            with Image.open(photo) as im:
                im.draft("RGB", (1200, 1200))
                im = ImageOps.exif_transpose(im).convert("RGB")
                im.thumbnail((1200, 1200))
                im.save(self.thumb_path(photo), "JPEG", quality=85)
        except Exception as e:
            log.warning("thumbnail failed for %s: %s", photo, e)

    def photo_file(self, sid: str, slot: int, thumb: bool = True) -> Path:
        s = self.get(sid)
        name = s.photos[slot]
        if not name:
            raise KeyError(f"slot {slot} empty")
        p = self.path(sid) / name
        t = self.thumb_path(p)
        return t if thumb and t.exists() else p

    # ---------- strip ----------
    def _footer(self) -> str:
        tpl = self.cfg["strip"].get("footer", "")
        return tpl.format(event=self.cfg.get("event_name", ""), date=datetime.now().strftime("%d %b %Y"))

    def _frame(self, name: str) -> photostrip.Frame:
        if name not in self.frames:
            raise ValueError(f"Unknown frame {name!r}")
        return self.frames[name]

    def preview(self, sid: str, frame: str) -> Image.Image:
        s = self.get(sid)
        if None in s.photos:
            raise ValueError("Not all photos taken yet")
        thumbs = [self.photo_file(sid, i, thumb=True) for i in range(self.n)]
        return photostrip.render(self._frame(frame), thumbs, self.size, self._footer(), scale=0.5)

    def generate(self, sid: str, frame: str) -> Session:
        s = self.get(sid)
        if None in s.photos:
            raise ValueError("Not all photos taken yet")
        originals = [self.path(sid) / p for p in s.photos if p]
        img = photostrip.render(self._frame(frame), originals, self.size, self._footer())
        out = self.path(sid) / f"strip-{frame}.jpg"
        img.save(out, "JPEG", quality=94, dpi=(300, 300))
        s.frame, s.strip = frame, out.name
        s.drive_status, s.drive_url, s.drive_error = "off", None, None
        if self.sharer is not None:
            s.drive_status = "uploading"
            threading.Thread(target=self._upload, args=(sid, out), daemon=True).start()
        self.save(s)
        return s

    def save_sheet(self, sid: str, png: bytes) -> tuple[Session, Path]:
        """Store the browser-composited picture (PNG) next to the originals. Never overwrites."""
        if not png.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("Not a PNG")
        s = self.get(sid)
        k = 1 + sum(1 for h in s.history if h.startswith("sheet-"))
        out = self.path(sid) / f"sheet-{k}.png"
        out.write_bytes(png)
        s.history.append(out.name)
        s.strip = out.name
        self.save(s)
        return s, out

    def _qr_link(self, res) -> str:
        """Link the QR opens. drive.qr_link: download (default: phone downloads the photo straight away) | view (Drive page)."""
        return res.view_link if self.cfg.get("drive", {}).get("qr_link", "download") == "view" else res.download_link

    def upload_now(self, sid: str, path: Path) -> str:
        """Synchronous Drive upload (the share screen waits on it). Returns the public link."""
        if self.sharer is None:
            raise RuntimeError("Google Drive is not connected. Run: python scripts/drive_check.py")
        res = self.sharer.upload(path, self.cfg.get("event_name", "Photobooth"), name=f"{sid}-{path.name}")
        s = self.get(sid)
        link = self._qr_link(res)
        s.drive_status, s.drive_url, s.drive_error = "done", link, None
        self.save(s)
        log.info("session %s uploaded %s: %s (page: %s)", sid, path.name, link, res.view_link)
        return link

    def _upload(self, sid: str, path: Path) -> None:
        try:
            res = self.sharer.upload(path, self.cfg.get("event_name", "Photobooth"), name=f"{sid}.jpg")
            status, url, err = "done", self._qr_link(res), None
            log.info("session %s uploaded: %s", sid, url)
        except Exception as e:
            status, url, err = "failed", None, str(e)
            log.error("session %s upload failed: %s", sid, e)
        s = self.get(sid)
        if s.strip == path.name:  # ignore if a newer strip replaced this one meanwhile
            s.drive_status, s.drive_url, s.drive_error = status, url, err  # type: ignore[assignment]
            self.save(s)
