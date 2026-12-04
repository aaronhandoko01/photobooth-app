# Photobooth — Build Plan (local, simple)

Goal: guest presses the clicker → 4 photos from the Sony camera → guest picks a frame →
strip is generated → strip is uploaded to Google Drive → QR code on screen opens it on their phone.

## Stack (kept minimal)
- **Camera:** `gphoto2` CLI called from Python (subprocess). No SDK unless gphoto2 fails.
- **Backend:** FastAPI (one process) + Pillow for strips + `qrcode` for QR images.
- **Frontend:** React + Vite + Tailwind, a single full-screen page with a state machine.
- **Sharing:** Google Drive API (OAuth "desktop app" login once, token saved locally).
  Upload strip → set "anyone with link can view" → put the link in a QR code.
  Fallback if there's no internet: QR to `http://<mac-LAN-IP>:8000/s/<random-id>`.
- **Storage:** `output/<session-id>/` with originals + strip. Nothing is ever deleted automatically.

## Phases

### Phase 1 — Camera feasibility (NOW)
1. `brew install gphoto2`
2. Configure the camera for PC Remote (see README "Camera settings").
3. `python scripts/camera_check.py detect` → camera listed.
4. `python scripts/camera_check.py capture` → JPEG appears in `output/test/`.
5. `python scripts/camera_check.py burst 4` → 4 consecutive captures, timings printed.
6. `python scripts/camera_check.py preview` → one live-view frame saved (tells us if USB preview works).
7. Webcam adapter (`camera/webcam.py`, OpenCV) + `--source webcam` so everything can be tested without the DSLR.
Exit criterion: 4 consecutive captures with no failures, on the real camera (and on the webcam).
Rules, edge cases and alternatives: see AGENTS.md.

### Phase 2 — Backend
- `camera/base.py` interface, `camera/gphoto.py`, `camera/mock.py` (already started).
- Session manager: start → capture ×4 → retake(n) → choose frame → generate → share.
- One global camera lock (only one capture at a time).
- Endpoints: `/api/camera/status`, `/api/session/start`, `/api/session/{id}/capture`,
  `/api/session/{id}/retake/{n}`, `/api/frames`, `/api/session/{id}/generate`,
  `/api/session/{id}/share`, `/api/preview.mjpg` (live view, if Phase 1 shows it works).
- Guest-facing route only: `/s/{id}` (download). Everything else bound to localhost.

### Phase 3 — Frontend
Screens: Welcome → Preview → Countdown/Capture ×4 → Review (retake) → Pick frame → QR/Done → back to Welcome.
- Clicker keys: ArrowRight/PageDown = next/confirm, ArrowLeft/PageUp = back/retake/prev frame, Escape = cancel.
- Input is ignored while a capture is in progress; 400 ms debounce against double presses.
- `/diagnostics` page that shows the key codes your clicker sends.

### Phase 4 — Frames & strips
- Frames are PNGs with transparent holes in `templates/<name>/frame.png` + `layout.json`
  (hole rectangles). That way anyone can design a frame in Canva/Photoshop.
- Default: 600×1800 (2×6 in @ 300 DPI), 4 photos stacked, centre-cropped to fit.
- Optional 4×6 "double strip" for printing.

### Phase 5 — Sharing & polish
- Google Drive upload + QR. Offline fallback to LAN link.
- Auto-reset to Welcome after N seconds. Config in `config.yaml`.
- Mock-camera tests for the full flow (pytest).
- `start.sh` launches everything and opens Chrome in kiosk mode.
