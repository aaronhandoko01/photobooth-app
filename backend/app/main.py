"""FastAPI app. Run from photobooth/:  .venv/bin/uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8000"""
from __future__ import annotations

import asyncio
import io
import json
import os
import sys
import threading
import time
import logging
import socket
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler
from pathlib import Path

import qrcode
import yaml
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel

from .camera import CameraError
from .services.frame_png import scan_frames
from .camera.factory import make_camera
from .config import ROOT, load_config
from .services.session import BusyError, Session, SessionManager

OUTPUT = ROOT / "output"
(OUTPUT / "logs").mkdir(parents=True, exist_ok=True)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    handlers=[logging.StreamHandler(), RotatingFileHandler(OUTPUT / "logs" / "photobooth.log", maxBytes=5_000_000, backupCount=3)],
)
log = logging.getLogger("main")

cfg = load_config()
state: dict = {}

# Screen orientation picked on screen (overrides screen.orientation in config.yaml).
DISPLAY_CHOICE = ROOT / "display.json"
ORIENTATIONS = ("landscape", "right", "left")
BOOTH_SETTINGS = ROOT / "booth_settings.json"  # on-screen changes (countdown timer); overrides config.yaml
COUNTDOWN_RANGE = (1, 15)


TIMER_FILE = ROOT / "timer_system.yaml"  # booth timers; read on every /api/config, so a screen refresh picks up edits
TIMER_DEFAULTS = {"choose_seconds": 60, "countdown_seconds": 5, "qr_seconds": 20}
TIMER_RANGE = {"choose_seconds": (10, 600), "countdown_seconds": COUNTDOWN_RANGE, "qr_seconds": (5, 300)}


def timers() -> dict:
    """timer_system.yaml (falls back to config.yaml booth values, then the defaults). Bad values are clamped."""
    b = cfg["booth"]
    out = {k: int(b.get(k, v)) for k, v in TIMER_DEFAULTS.items()}
    if TIMER_FILE.exists():
        try:
            saved = yaml.safe_load(TIMER_FILE.read_text()) or {}
            for k in TIMER_DEFAULTS:
                v = saved.get(k)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    lo, hi = TIMER_RANGE[k]
                    out[k] = int(min(max(v, lo), hi))
                elif v is not None:
                    log.warning("%s: %s must be a number of seconds, got %r", TIMER_FILE.name, k, v)
        except (yaml.YAMLError, AttributeError) as e:
            log.warning("ignoring %s: %s", TIMER_FILE.name, e)
    return out


def booth_settings() -> dict:
    """Timers (timer_system.yaml) + the mirror choice made on screen (booth_settings.json)."""
    out: dict = {**timers(), "mirror": cfg["camera"].get("mirror")}
    if BOOTH_SETTINGS.exists():
        try:
            saved = json.loads(BOOTH_SETTINGS.read_text())
            if isinstance(saved.get("mirror"), bool):
                out["mirror"] = saved["mirror"]
        except ValueError as e:
            log.warning("ignoring %s: %s", BOOTH_SETTINGS.name, e)
    return out


def orientation() -> str:
    o = cfg.get("screen", {}).get("orientation", "landscape")
    if DISPLAY_CHOICE.exists():
        try:
            o = json.loads(DISPLAY_CHOICE.read_text())["orientation"]
        except (ValueError, KeyError) as e:
            log.warning("ignoring %s: %s", DISPLAY_CHOICE.name, e)
    return o if o in ORIENTATIONS else "landscape"


# Camera picked on screen (overrides camera.webcam_name in config.yaml; survives restarts).
CAMERA_CHOICE = ROOT / "camera_choice.json"
if cfg["camera"]["source"] == "webcam" and CAMERA_CHOICE.exists():
    try:
        cfg["camera"]["webcam_name"] = json.loads(CAMERA_CHOICE.read_text())["name"]
    except (ValueError, KeyError) as e:
        log.warning("ignoring %s: %s", CAMERA_CHOICE.name, e)


def lan_ip() -> str:
    if cfg["server"].get("lan_ip"):
        return cfg["server"]["lan_ip"]
    try:  # no packet is sent; just asks the OS which interface routes outward
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def make_sharer():
    d = cfg.get("drive", {})
    if not d.get("enabled"):
        return None
    from .services.share_drive import DriveError, DriveSharer
    sharer = DriveSharer(
        credentials_file=ROOT / d["credentials_file"], token_file=ROOT / d["token_file"],
        state_file=ROOT / d["state_file"], target_folder_id=d.get("target_folder_id"),
        app_folder_name=d.get("app_folder_name", "Photobooth (app)"), timeout_seconds=d.get("timeout_seconds", 30),
    )
    try:
        sharer.login(allow_browser=False)
        log.info("Drive ready as %s", sharer.account_email())
    except DriveError as e:
        log.warning("Drive disabled: %s", e)
        return None
    except Exception as e:
        log.warning("Drive unreachable at startup (%s); uploads will be attempted anyway", e)
    return sharer


def restart_server(reason: str) -> None:
    """Re-exec this process (same PID, so start.sh's caffeinate/trap keep working). Used to pick up a
    camera that was plugged in after start. At most once every 2 minutes, so a camera that is present but
    genuinely broken can't cause a restart loop."""
    last = float(os.environ.get("PHOTOBOOTH_LAST_RESTART", "0"))
    if time.time() - last < 120:
        log.warning("not restarting (%s): last restart was under 2 minutes ago", reason)
        return
    log.warning("restarting server: %s", reason)
    os.environ["PHOTOBOOTH_LAST_RESTART"] = str(time.time())
    logging.shutdown()
    os.execv(sys.executable, [sys.executable, *sys.argv])


async def camera_watchdog() -> None:
    """Every 10 s while the chosen webcam isn't working: if macOS can see it again, restart to pick it up."""
    cam = state["camera"]
    if cfg["camera"]["source"] != "webcam" or not hasattr(cam, "plugged_in_but_unseen"):
        return
    await asyncio.sleep(15)
    while True:
        await asyncio.sleep(10)
        try:
            if cam.healthy:
                continue
            s = await run_in_threadpool(cam.status)  # maybe it simply works again
            if not s.connected and await run_in_threadpool(cam.plugged_in_but_unseen):
                restart_server(f"camera '{cam.name}' is plugged in again")
        except Exception as e:  # never let the watchdog die
            log.warning("camera watchdog: %s", e)


@asynccontextmanager
async def lifespan(_: FastAPI):
    camera = make_camera(cfg)
    state["camera"] = camera
    state["sessions"] = SessionManager(cfg, camera, OUTPUT, ROOT / "templates", sharer=make_sharer())
    log.info("camera=%s  LAN=http://%s:%s", cfg["camera"]["source"], lan_ip(), cfg["server"]["port"])
    watchdog = asyncio.create_task(camera_watchdog())
    yield
    watchdog.cancel()
    if hasattr(camera, "close"):
        camera.close()


app = FastAPI(title="Photobooth", lifespan=lifespan)


@app.middleware("http")
async def guest_guard(request: Request, call_next):
    # Only /s/<share_id> is reachable from other devices; everything else is booth-only.
    host = request.client.host if request.client else ""
    if host not in ("127.0.0.1", "::1", "localhost") and not request.url.path.startswith("/s/"):
        return JSONResponse({"code": "forbidden", "message": "Not available from the network"}, status_code=403)
    return await call_next(request)


@app.exception_handler(CameraError)
async def camera_error(_: Request, e: CameraError):
    return JSONResponse({"code": e.code, "message": str(e)}, status_code=503)


@app.exception_handler(BusyError)
async def busy_error(_: Request, e: BusyError):
    return JSONResponse({"code": "busy", "message": str(e)}, status_code=409)


@app.exception_handler(KeyError)
async def not_found(_: Request, e: KeyError):
    return JSONResponse({"code": "not_found", "message": f"Not found: {e}"}, status_code=404)


@app.exception_handler(ValueError)
async def bad_request(_: Request, e: ValueError):
    return JSONResponse({"code": "bad_request", "message": str(e)}, status_code=400)


def mgr() -> SessionManager:
    return state["sessions"]


class SessionOut(BaseModel):
    id: str
    photos: list[str | None]
    frame: str | None
    strip_url: str | None
    drive_status: str
    drive_url: str | None
    drive_error: str | None
    lan_url: str
    cancelled: bool


def out(s: Session) -> SessionOut:
    return SessionOut(
        id=s.id,
        photos=[f"/api/session/{s.id}/photo/{i}?v={p}" if p else None for i, p in enumerate(s.photos)],
        frame=s.frame,
        strip_url=f"/api/session/{s.id}/strip?v={s.strip}" if s.strip else None,
        drive_status=s.drive_status, drive_url=s.drive_url, drive_error=s.drive_error,
        lan_url=f"http://{lan_ip()}:{cfg['server']['port']}/s/{s.share_id}",
        cancelled=s.cancelled,
    )


# ---------- config / camera ----------
@app.get("/api/config")
def get_config():
    b = cfg["booth"]
    return {
        "event_name": cfg.get("event_name", ""), "photo_count": b["photo_count"],
        **booth_settings(),
        "show_photo_seconds": b["show_photo_seconds"],
        "auto_reset_seconds": b["auto_reset_seconds"], "preview": cfg["camera"].get("preview", True),
        "camera_source": cfg["camera"]["source"], "keys": cfg["keys"],
        "drive_enabled": mgr().sharer is not None,
        "orientation": orientation(),
        "theme": {
            "title": cfg.get("theme", {}).get("title", "Christmas"),
            "kicker": cfg.get("theme", {}).get("kicker", "Merry"),
            "subtitle": cfg.get("theme", {}).get("subtitle", ""),
        },
    }


class DisplayIn(BaseModel):
    orientation: str


@app.post("/api/display")
def set_display(body: DisplayIn):
    if body.orientation not in ORIENTATIONS:
        raise HTTPException(400, f"orientation must be one of {', '.join(ORIENTATIONS)}")
    DISPLAY_CHOICE.write_text(json.dumps({"orientation": body.orientation}))
    log.info("screen orientation set to %s", body.orientation)
    return {"orientation": body.orientation}


@app.get("/api/camera/status")
async def camera_status():
    s = await run_in_threadpool(state["camera"].status)
    return s.__dict__


@app.get("/api/cameras")
async def cameras():
    """Cameras the operator can switch between (webcam source only)."""
    cam = state["camera"]
    if cfg["camera"]["source"] != "webcam":
        return {"switchable": False, "current": None, "cameras": []}
    from .camera.webcam import fresh_video_devices, list_video_devices
    names = await run_in_threadpool(fresh_video_devices)  # what macOS sees now, not this process's stale list
    if names is None:
        names = await run_in_threadpool(list_video_devices)
    return {"switchable": True, "current": getattr(cam, "name", None) or getattr(cam, "device_name", None), "cameras": names}


@app.post("/api/camera/reconnect")
def reconnect_camera():
    """Restart the server in ~0.5 s so it sees cameras plugged in since it started. The screen waits and retries."""
    os.environ.pop("PHOTOBOOTH_LAST_RESTART", None)  # manual request: skip the 2-minute guard
    threading.Timer(0.5, restart_server, args=("reconnect requested on screen",)).start()
    return {"restarting": True}


class SettingsIn(BaseModel):
    countdown_seconds: int | None = None
    mirror: bool | None = None  # flip the picture left↔right (preview AND final photo)


@app.post("/api/settings")
def set_settings(body: SettingsIn):
    lo, hi = COUNTDOWN_RANGE
    if body.countdown_seconds is not None and not lo <= body.countdown_seconds <= hi:
        raise HTTPException(400, f"countdown_seconds must be {lo}-{hi}")
    saved: dict = {}
    if BOOTH_SETTINGS.exists():
        try:
            saved = json.loads(BOOTH_SETTINGS.read_text())
        except ValueError:
            saved = {}
    saved.update({k: v for k, v in body.model_dump().items() if v is not None})
    BOOTH_SETTINGS.write_text(json.dumps(saved))
    log.info("booth settings: %s", saved)
    return saved


class SelectCameraIn(BaseModel):
    name: str


@app.post("/api/camera/select")
async def select_camera(body: SelectCameraIn):
    if cfg["camera"]["source"] != "webcam":
        raise HTTPException(400, "Switching cameras only works with camera.source: webcam")
    from .camera.webcam import list_video_devices
    cam = state["camera"]
    if body.name not in await run_in_threadpool(list_video_devices):
        # macOS may have it while this process doesn't yet: remember the choice and restart to pick it up.
        CAMERA_CHOICE.write_text(json.dumps({"name": body.name}))
        os.environ.pop("PHOTOBOOTH_LAST_RESTART", None)
        threading.Timer(0.5, restart_server, args=(f"switching to newly plugged-in camera '{body.name}'",)).start()
        return {"connected": False, "model": None, "port": None, "battery": None, "message": "restarting", "restarting": True}
    await run_in_threadpool(cam.select, body.name)
    s = await run_in_threadpool(cam.status)
    if s.connected:
        CAMERA_CHOICE.write_text(json.dumps({"name": body.name}))
        log.info("camera switched to %s", body.name)
    return s.__dict__


@app.get("/api/preview.mjpg")
async def preview(request: Request):
    if not cfg["camera"].get("preview", True):
        raise HTTPException(404, "Preview disabled")
    cam = state["camera"]
    first = await run_in_threadpool(cam.preview_frame)  # fail fast with a proper error

    async def frames():
        frame = first
        while not await request.is_disconnected():
            yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + frame + b"\r\n"
            await asyncio.sleep(0.05)
            try:
                frame = await run_in_threadpool(cam.preview_frame)
            except CameraError as e:
                log.warning("preview stopped: %s", e)
                return

    return StreamingResponse(frames(), media_type="multipart/x-mixed-replace; boundary=frame")


# ---------- sessions ----------
class StartIn(BaseModel):
    poses: int | None = None


@app.post("/api/session/start", response_model=SessionOut)
def start_session(body: StartIn | None = None):
    return out(mgr().start(body.poses if body else None))


@app.get("/api/session/{sid}", response_model=SessionOut)
def get_session(sid: str):
    return out(mgr().get(sid))


@app.post("/api/session/{sid}/capture/{slot}", response_model=SessionOut)
def capture(sid: str, slot: int):  # sync def -> runs in threadpool, blocks until the file is on disk
    return out(mgr().capture(sid, slot))


@app.post("/api/session/{sid}/cancel", response_model=SessionOut)
def cancel(sid: str):
    return out(mgr().cancel(sid))


@app.get("/api/session/{sid}/photo/{slot}")
def photo(sid: str, slot: int, full: bool = False):
    return FileResponse(mgr().photo_file(sid, slot, thumb=not full), media_type="image/jpeg")


@app.post("/api/session/{sid}/sheet")
async def upload_sheet(sid: str, request: Request):
    """Receives the finished PNG composited in the browser, saves it, uploads it to Drive."""
    png = await request.body()
    if len(png) > 40_000_000:
        raise ValueError("Image too large")
    s, path = await run_in_threadpool(mgr().save_sheet, sid, png)
    lan = out(s).lan_url
    try:
        link = await run_in_threadpool(mgr().upload_now, sid, path)
    except Exception as e:
        log.error("drive upload failed for %s: %s", sid, e)
        s = mgr().get(sid)
        s.drive_status, s.drive_error = "failed", str(e)
        mgr().save(s)
        return JSONResponse({"code": "upload_failed", "message": str(e), "lan_url": lan}, status_code=502)
    return {"link": link, "lan_url": lan}


@app.get("/api/frames")
def frames():
    return [{"name": f.name, "title": f.title} for f in mgr().frames.values()]


@app.get("/api/session/{sid}/preview/{frame}")
def frame_preview(sid: str, frame: str):
    buf = io.BytesIO()
    mgr().preview(sid, frame).save(buf, "JPEG", quality=85)
    return Response(buf.getvalue(), media_type="image/jpeg")


class GenerateIn(BaseModel):
    frame: str


@app.post("/api/session/{sid}/generate", response_model=SessionOut)
def generate(sid: str, body: GenerateIn):
    return out(mgr().generate(sid, body.frame))


@app.get("/api/session/{sid}/strip")
def strip(sid: str):
    s = mgr().get(sid)
    if not s.strip:
        raise KeyError("strip")
    return FileResponse(mgr().path(sid) / s.strip, media_type=_mime(s.strip))


def _mime(name: str) -> str:
    return "image/png" if name.lower().endswith(".png") else "image/jpeg"


@app.get("/api/history")
def history(limit: int = 60):
    """Finished pictures, newest first, so the operator can show a guest their QR again."""
    items = []
    for f in sorted(mgr().dir.glob("*/session.json"), reverse=True):
        try:
            s = mgr().get(f.parent.name)
        except Exception:  # noqa: BLE001 — skip a broken session file, never fail the list
            continue
        if not s.strip:
            continue
        o = out(s)
        items.append({
            "id": s.id, "created": s.created, "image": f"/api/session/{s.id}/strip?v={s.strip}",
            "drive_url": o.drive_url if o.drive_status == "done" else None, "lan_url": o.lan_url,
        })
        if len(items) >= limit:
            break
    return items


# ---------- frame designs (PNG with transparent photo holes, anywhere under templates/) ----------
FRAMES_DIR = ROOT / "templates"


@app.get("/api/custom-frames")
def custom_frames():
    return [f.__dict__ for f in scan_frames(FRAMES_DIR)]


@app.get("/api/custom-frames/{name:path}")
def custom_frame_png(name: str):
    path = (FRAMES_DIR / name).resolve()
    if not path.is_relative_to(FRAMES_DIR.resolve()) or path.suffix.lower() != ".png" or not path.is_file():
        raise HTTPException(404, "Not found")
    return FileResponse(path, media_type="image/png")


@app.get("/api/session/{sid}/qr.png")
def qr(sid: str):
    o = out(mgr().get(sid))
    url = o.drive_url if o.drive_status == "done" and o.drive_url else o.lan_url
    q = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=10, border=2)
    q.add_data(url)
    buf = io.BytesIO()
    q.make_image().save(buf, "PNG")
    return Response(buf.getvalue(), media_type="image/png", headers={"X-QR-URL": url, "Cache-Control": "no-store"})


# ---------- guest download (LAN) ----------
@app.get("/s/{share_id}")
def guest_download(share_id: str):
    s = mgr().by_share_id(share_id)
    if not s or not s.strip:
        raise HTTPException(404, "Not found")
    return FileResponse(mgr().path(s.id) / s.strip, media_type=_mime(s.strip), filename=f"photobooth-{s.id}{Path(s.strip).suffix}",
                        content_disposition_type="inline")  # opens the picture: press and hold → save to Photos (iPhone)


# ---------- booth screen (pre-built frontend, `npm run build` → frontend/dist) ----------
# Registered last so every /api and /s route above wins. Dev mode (DEV=1 ./start.sh) uses Vite instead.
DIST = ROOT / "frontend" / "dist"
if (DIST / "index.html").exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")  # hashed names → cacheable

    @app.get("/{path:path}", include_in_schema=False)
    def screen(path: str):
        if path.startswith(("api/", "s/")):
            raise HTTPException(404, "Not found")
        f = (DIST / path).resolve()
        if path and f.is_file() and DIST.resolve() in f.parents:  # fonts, images from public/
            return FileResponse(f)
        return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-cache"})
else:
    log.warning("frontend/dist not built: run `cd frontend && npm run build` (or DEV=1 ./start.sh)")
