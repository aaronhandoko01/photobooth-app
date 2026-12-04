# AGENTS.md — Photobooth

Instructions for any AI agent or developer working in this repo. Read this before changing code.
If something here conflicts with a request, raise it. Don't silently ignore either one.

---

## 1. What we are building

A **local** photobooth that runs on one Mac (Apple Silicon):

1. Guest presses a presentation clicker.
2. The app takes **4 photos** with a countdown before each.
3. Guest reviews the photos, retakes any of them, and **chooses a frame**.
4. The app composes a **2×6 in photo strip** (600×1800 px @ 300 DPI by default).
5. The strip is uploaded to **Google Drive**, and a **QR code** is shown that opens it on the guest's phone.
6. The app resets for the next guest.

Keep it simple. This is a single-machine app for events, not a SaaS product.

### Camera sources (all must be supported, selectable in config)

| Source | Use | Final photo | Live preview |
|---|---|---|---|
| `mock` | dev, tests, CI | generated JPEG | generated frames |
| `webcam` | testing without a DSLR; backup at events | webcam frame (≤1080p typically) | same webcam |
| `gphoto2` | **production**, Sony A7 III (and others if verified) | full-res camera JPEG via USB | gphoto2 live view **if verified**, else HDMI capture card |

Preview source and capture source are **configured separately**. Example: capture with `gphoto2`
and preview from an HDMI capture card, which shows up as a webcam. Never use a preview frame as
the final photo when a DSLR is the capture source.

---

## 2. Stack and layout

- Backend: Python 3.11+ (venv uses Homebrew **python@3.13**; rebuilt 2026-11-23 after a brew upgrade removed 3.14 and broke `.venv` — `start.sh` now detects this), FastAPI, Pillow, `qrcode`, `opencv-python` (webcam only)
- Frontend: React + TypeScript + Vite + Tailwind, one full-screen page
- Camera control: `gphoto2` CLI via `subprocess` (Homebrew: gphoto2 2.5.32 / libgphoto2 2.5.34 verified installed)
- Sharing: Google Drive API (`google-api-python-client`, `google-auth-oauthlib`)
- Storage: local filesystem only

```
photobooth/
├── AGENTS.md            ← this file
├── PLAN.md              ← phases / roadmap
├── README.md            ← setup + hardware test instructions
├── config.yaml          ← all tunables (create in Phase 2)
├── backend/app/
│   ├── camera/          base.py · gphoto.py · webcam.py · mock.py · (sony_sdk.py only if needed)
│   ├── services/        session.py · photostrip.py · storage.py · share_drive.py · qr.py
│   └── main.py          FastAPI app
├── frontend/            React app
├── templates/<frame>/   frame.png + layout.json
├── scripts/             camera_check.py (hardware tests), start.sh
├── tests/               pytest, mock camera only
└── output/              photos (git-ignored, NEVER auto-deleted)
```

### Camera interface (do not bypass)
All camera access goes through `backend/app/camera/base.py`:
- `status() -> CameraStatus`
- `capture(dest_dir, stem) -> CaptureResult`: blocks until the file **is on disk**
- `preview_frame() -> bytes`: one JPEG, or raises `CameraError("unsupported" | ...)`

Errors are always `CameraError(code, message)`. Codes: `not_installed, not_found, busy, timeout,
capture_failed, no_jpeg, no_preview, unsupported, permission_denied, disk_full`.
Higher layers branch on `code`, never on message text.

---

## 3. Hard rules / restrictions

1. **Never claim a hardware test passed unless its output was observed.** Ask the user to run
   hardware commands and paste the output. Mock or webcam success says nothing about the DSLR.
2. **Never invent camera SDK methods or gphoto2 config names.** Check with `gphoto2 --list-config`,
   `--abilities`, or official docs. Config names differ per model.
3. **Never delete or overwrite original photos.** Save originals immediately after transfer.
   Retakes create a new file (`photo-2-retake1.jpg`) and the old one stays.
4. **One camera operation at a time.** Capture, preview, and status share one lock. Preview
   streaming pauses during capture.
5. **No unnecessary infrastructure:** no Docker, Redis, Postgres, Celery, or cloud servers.
   Google Drive is the only external service, and only for sharing.
6. **Core flow must work offline.** If Drive is unreachable, the booth still captures, composes,
   and shows a local-network QR. Drive upload retries later.
7. **No `localhost` / `127.0.0.1` in any QR code.** Use the Drive link or the Mac's LAN IP.
8. **Admin/camera endpoints are localhost-only.** Only `/s/{share_id}` (strip download) is
   reachable from the LAN. Share IDs are random (`secrets.token_urlsafe(16)`), never sequential.
9. **Camera-specific code stays inside `camera/`.** Session/strip code must not know which camera is used.
10. **Every subprocess call has a timeout.** No unbounded waits, no unbounded retries (max 1–2).
11. **Secrets never committed:** `credentials.json`, `token.json`, `.env` are git-ignored.
12. **Phase gate:** don't build DSLR-dependent features (e.g. gphoto2 live view in the UI)
    until the matching hardware test has passed on the real camera.
13. Python: type hints everywhere, `dataclass`/Pydantic models for API I/O, `logging` not `print`
    (except in `scripts/`). TypeScript: `strict: true`.

---

## 4. Camera: DSLR via gphoto2 (primary)

### Verified facts (from `gphoto2 --list-cameras` on this Mac, 2026-11-20)
- `Sony Alpha-A7 III (PC Control)` is listed. **Primary target.**
- `Sony ILME-FX3 (PC Control)` is listed.
- `Sony ILCE-7C (Control)` is listed (original A7C, **not** the A7C II).
- **A7C II (ILCE-7CM2) and FX30 are NOT listed.** They might work as generic PTP. Unverified.
  If they don't work, see §6 alternatives.
- Listed ≠ working. Capture, transfer, repeated capture, and live view must each be tested on hardware.

### Required camera settings (tell the user before every hardware test)
- A7 III: `USB Connection → PC Remote`; `PC Remote Settings → Still Img. Save Dest. → PC+Camera`
- A7C II: `PC Remote Function → PC Remote: On`, `Cnct Method: USB`, `Still Img. Save Dest. → PC+Camera`,
  `USB Connection Mode → Remote Shooting`
- File format **JPEG** (or RAW+JPEG; the adapter keeps both and uses the JPEG)
- Focus **MF** pre-set, or **AF-S + Priority = Release**. If AF can't lock, the shutter won't fire,
  which shows up as a timeout.
- Auto Review **off**. Auto power-off set to max. Bluetooth/smartphone remote **off**.
- Data-capable USB-C cable, plugged directly into the Mac (no unpowered hubs).
- Prefer `PC+Camera` so the SD card holds a backup of every shot.

### Commands
```bash
gphoto2 --auto-detect
gphoto2 --summary
gphoto2 --list-config                          # discover real config names for this body
gphoto2 --capture-image-and-download --filename "out/%Y%m%d-%H%M%S.%C"
gphoto2 --capture-preview --filename preview.jpg
gphoto2 --capture-movie=5s --stdout > out.mjpg # live view stream test
python scripts/camera_check.py detect|capture|burst 4|preview [-v]
```

### macOS specifics
- `PTPCamera` / `ptpcamerad` grab the camera on plug-in, which causes "Could not claim the USB device".
  The adapter kills them before each command. Photos, Image Capture, Imaging Edge, Lightroom,
  and Capture One must be closed.
- gphoto2 also uses an exclusive USB claim, so **only one process** can use the camera.
  The backend owns it. Don't run `camera_check.py` while the server is running.

---

## 5. Camera: webcam (testing + backup)

- Implement `camera/webcam.py` with OpenCV `cv2.VideoCapture(index, cv2.CAP_AVFOUNDATION)`.
- Config: `webcam.index` (0 = built-in FaceTime camera; Continuity Camera iPhones and HDMI capture
  cards appear as extra indices), `webcam.width/height` (request 1920×1080; read back the actual size and log it).
- **Black frames (observed 2026-11-20):** this Mac has 2 cameras (FaceTime HD + iPhone Continuity
  Camera). A camera index returned frames that opened fine but were pure black (mean ≈ 1/255). The index
  order isn't stable, so `webcam_index: auto` probes 0–3 and skips black or no-frame devices. Never
  assume index 0 = built-in.
- Keep the device open for the session (opening takes ~1 s). Release it on shutdown.
- **Warm-up:** discard the first ~5–10 frames after opening. Early frames are dark or green while auto-exposure settles.
- `capture()` grabs a fresh frame. Flush buffered frames (`grab()` a few times) so the photo isn't stale.
- `preview_frame()` returns a downscaled JPEG (~640px wide, quality 70).
- **Mirroring:** mirror the *preview* (people expect a mirror) but save the *photo un-mirrored*.
  Make both configurable.
- **macOS camera permission:** the process running Python (Terminal, iTerm, or VS Code) needs
  System Settings → Privacy & Security → Camera. When denied, OpenCV returns no frames instead
  of raising, so treat "opened but no frames" as `permission_denied` with an actionable message.
- `opencv-python` wheels for Python 3.14 may lag. If install fails, recreate the venv with
  `brew install python@3.12` and verify before claiming it works.
- Alternative (no OpenCV): browser `getUserMedia` in the frontend, uploading the captured frame.
  Only use this if OpenCV is unusable. It breaks the "backend owns the camera" model.

---

## 6. Alternatives if gphoto2 fails (in order of preference)

1. **Different gphoto2 approach:** try `--trigger-capture` + `--wait-event-and-download=FILEADDED`,
   or set `capturetarget` via `--set-config`. Check `--list-config` first.
2. **Folder-watch adapter** (`camera/folder_watch.py`): Sony **Imaging Edge Desktop "Remote"**
   (official, macOS) saves shots into a folder, and the app watches that folder for new files.
   - Limitation: the shutter is fired from Imaging Edge or the camera itself, not by our app. That's OK for
     a manual or attendant-operated booth, but it breaks the automatic countdown flow.
3. **Sony Camera Remote SDK** (official, C++). Check Sony's site for current macOS/arm64 support
   and the model list (A7C II is expected to be supported by the SDK, but **verify**). Needs a small
   C++ CLI wrapper that we call via subprocess, the same pattern as gphoto2. There are no official Python
   bindings, so don't assume any.
4. **Sony Camera Remote Command (PTP)**: last resort. Don't write a custom PTP stack unless 1–3 fail.
5. **Camera as webcam:** A7C II supports native **USB Streaming (UVC)**. A7 III needs Imaging Edge
   Webcam (check macOS support). Then use the `webcam` adapter at ≤1080p.
   - Restriction: while in streaming mode the camera is **not** in PC Remote mode, so you can't
     combine this with gphoto2 capture over the same USB cable.

**Live view fallback:** camera HDMI out → USB capture card → `webcam` adapter as **preview only**;
capture still goes through gphoto2. Turn off the HDMI info display on the camera so menus and overlays don't
show in the preview.

---

## 7. Session flow

States: `IDLE → PREVIEW → COUNTDOWN → CAPTURING → REVIEW → FRAME_SELECT → GENERATING → SHARE → IDLE`
(`CANCELLED` / `ERROR` can be entered from any state. Both return to IDLE.)

- The backend is the source of truth for session state. The frontend renders it.
- Session state is written to `output/<session_id>/session.json` after **every** transition,
  so it survives a browser refresh and a backend restart.
- The countdown for photo N+1 starts only **after** photo N is confirmed on disk.
- Show "Photo N of 4" and a brief thumbnail after each shot.
- Retake replaces the photo in the strip but keeps the old file on disk.

---

## 8. Clicker input

Default mapping (configurable): `ArrowRight`/`PageDown`/`Enter` = next/confirm,
`ArrowLeft`/`PageUp` = back/retake/previous frame, `Escape` = cancel, `R` = admin restart.

Edge cases:
- **Clickers vary:** some send `b`, `.`, `F5`, `Shift+F5`, or `Escape` (the "blank screen" and "start slideshow" buttons).
  `Escape` from a clicker may then cancel a session by accident. Require a long-press or double-press to cancel.
- Provide a `/diagnostics` screen that shows `event.key` and `event.code` for each press.
- Ignore `event.repeat`. Debounce ~400 ms. Ignore **all** input while `CAPTURING`/`GENERATING`.
- `preventDefault()` on mapped keys (PageDown would scroll, Space would click).
- Bluetooth clickers sleep, and the first press after idle may be dropped. Document this. Don't "fix" it with auto-repeat.
- Focus loss (a click outside the page, a macOS notification) stops keyboard events. Use kiosk mode and
  re-focus on `visibilitychange`/`blur`. Show a small "click to focus" overlay if focus is lost.

---

## 9. Photo strip

- Templates: `templates/<name>/frame.png` (transparent holes) + `layout.json`:
  `{ "size": [600, 1800], "slots": [[x, y, w, h], ...4], "background": "#fff" }`.
  Draw order: background → photos → frame PNG on top.
- Each photo: `ImageOps.exif_transpose()` first (portrait or rotated shots), then centre-crop to the
  slot aspect ratio (`ImageOps.fit`), then resize with LANCZOS.
- 24 MP JPEGs are slow to decode. Use `Image.draft()` / `reduce` before resizing.
- Convert to sRGB if the JPEG has a non-sRGB ICC profile (Sony "AdobeRGB" setting). Otherwise
  colours look dull on phones.
- Export JPEG quality 92–95, `dpi=(300,300)`. Optional 4×6 print sheet = two strips side by side.
- Frame validation on startup: the PNG size matches `layout.size`, there are 4 slots, and every slot is inside the canvas.
  If a frame is invalid, skip it and log the problem. Don't crash.

---

## 10. Sharing: Google Drive + QR

- **Auth: OAuth "Desktop app" client with the user's own Google account**, scope `drive.file`
  (the app can only see files it created).
  - **Do not use a service account.** Service accounts have no storage quota on personal Drive,
    so uploads fail.
  - First run opens a browser for consent and saves `token.json`. Run this **before** the event.
- **OAuth app in "Testing" status → refresh tokens expire after 7 days.** Re-authenticate the
  day before the event, or publish the OAuth app. `scripts/drive_check.py` should test upload
  plus the token.
- Upload to one folder per event (`Photobooth/<event-name>/`). Then set permission
  `{"type": "anyone", "role": "reader"}` and use `webViewLink` in the QR.
- Workspace / school (e.g. `@uni.sydney.edu.au`) accounts may **block "anyone with the link"**.
  Detect the 403 and tell the operator to use a personal Gmail.
- The upload runs in a background thread. Show the QR only when the upload succeeded. If it fails or the
  Mac is offline, show the **LAN QR** (`http://<LAN-IP>:<port>/s/<share_id>`) and queue a retry.
  - The LAN QR only works if the guest's phone is on the **same Wi-Fi**, and the venue Wi-Fi may isolate clients.
  - Note this on screen.
- **LAN IP:** auto-detect it, allow an override in config, and show it on the admin screen. It changes
  when Wi-Fi changes. macOS firewall may prompt to allow incoming connections for Python.
- Opening a Drive link needs mobile data or internet on the guest's phone.
- QR: error-correction level M, at least 300×300 px on screen, high contrast, with a short text
  URL underneath as a fallback.

### Privacy
- Drive files are public to anyone with the link. Say so on the share screen.
- Don't put names, emails, or any guest-entered text in filenames. Use the session ID only.
- Retention: document it in README. The operator deletes the Drive folder and `output/` after the event.

---

## 11. Reliability checklist (every item needs handling + a mock test where possible)

| Situation | Expected behaviour |
|---|---|
| Camera unplugged / off mid-session | `not_found`. Keep the photos already taken, show "Reconnect camera", let the guest retry that shot |
| Camera busy (macOS daemon, another app) | kill daemons, 1 retry, then `busy` with "close Photos/Image Capture" |
| Shutter didn't fire (AF fail) | timeout → retry once → error that suggests MF / Release priority |
| Transfer timeout | `timeout`. With `PC+Camera` the shot is still on the SD card. Tell the operator |
| RAW only configured | `no_jpeg` with the fix in the message |
| Camera battery low | show `battery` in admin status if the body reports it (best-effort; config name varies) |
| Camera auto-sleeps between guests | status poll every ~30 s keeps the connection alive; detect it and prompt to wake the camera |
| SD card full (PC+Camera) | capture fails, so surface the gphoto2 message and suggest switching to PC Only |
| Mac disk space low | check before each session (`shutil.disk_usage`). Refuse to start below ~2 GB free |
| Double clicker press | debounce + input locked during capture; backend also rejects concurrent capture (HTTP 409) |
| Browser refresh | frontend re-fetches the current session from the backend and resumes |
| Backend restart | sessions reload from `session.json`. An in-progress capture is marked failed and that shot can be retried |
| Webcam permission denied | `permission_denied` with the System Settings path |
| Webcam in use by Zoom/Teams | macOS usually shares it, but if there are no frames, report it clearly |
| No live preview | show a static "Get ready!" screen with the countdown. Never a broken image |
| Drive offline / token expired | LAN QR fallback + retry queue + admin warning |
| Mac sleeps / screen dims | run under `caffeinate -dimsu` (in `start.sh`) |
| Invalid frame template | skip it + log. At least the built-in plain frame always exists |
| Filename collisions | `<session>/<photo-n>[-retakeK].jpg`. Session IDs are unique |

Logging: rotate logs at `output/logs/photobooth.log`. Log every camera command, its duration, and its result.

---

## 12. Testing matrix

| Layer | How | Who runs it |
|---|---|---|
| Unit + flow | `pytest` with `MockCamera` (including `fail_every` and `connected=False`) | agent, any time |
| Strip rendering | golden-image tests on fixture JPEGs | agent |
| Webcam | `python scripts/camera_check.py --source webcam detect|capture|burst 4|preview` | user (needs camera permission) |
| DSLR | `python scripts/camera_check.py detect|capture|burst 4|preview` | **user, with output pasted back** |
| Drive | `python scripts/drive_check.py` (uploads a test image, prints link) | user (needs OAuth consent) |
| End-to-end | full booth run with mock → webcam → DSLR | user |

DSLR acceptance before Phase 2 hardware work: `burst 4` shows 4/4 success, and the time per shot is recorded.
Webcam acceptance: 4/4 captures at the expected resolution, preview frames returned.

---

## 13. Current status (update as phases complete)

- [x] gphoto2 installed and the Sony model list checked (§4)
- [x] Camera interface + gphoto2 adapter + mock adapter + `scripts/camera_check.py`
- [x] Mock burst test: 4/4 (observed)
- [x] Google Drive sharing: `services/share_drive.py` + `scripts/drive_check.py`. Observed 2026-11-20:
  signed in as the booth account, app folder created *inside* the target folder (no manual move
  needed), 5 s upload, link opens without login (HTTP 200, image/jpeg). OAuth app is in **Testing**
  mode with the booth account as Test user, so re-run `drive_check.py` within 7 days of the event.
- [x] Webcam adapter (`camera/webcam.py`, OpenCV 5.1.0 installed on Py3.14) + `--source webcam` flag. Imports OK; **not yet run on the real webcam**
- [ ] **DSLR hardware test on A7 III, awaiting user output**
- [ ] A7C II hardware test (not in the gphoto2 list, so expect to need §6)
- [x] Simple full app (2026-11-20): FastAPI backend (`main.py`, `services/session.py`, `services/photostrip.py`),
  React screen (`frontend/src/App.tsx`), 4 starter frames, Drive upload + QR with LAN fallback, `/#diag`
  key diagnostics, `start.sh`. `pytest` 4/4 with mock camera. Webcam status OK at 1920x1080 via API.
  No WebSocket yet: frontend polls during upload (simplest thing that works).
- [x] Christmas theme (2026-11-20): fonts in `assets/fonts` (OFL: Pinyon Script, Instrument Serif, Lora),
  copied to `frontend/public/fonts`. Decorations are code-drawn SVG in `frontend/src/theme/decor.tsx`.
  Frames are designed in `frontend/src/frames/FrameArt.tsx` → `scripts/build_frames.py` (Playwright +
  installed Chrome, needs Vite running) renders `templates/<name>/frame.png` with transparent photo holes.
  **Re-run build_frames.py after changing `theme`/`event_name` in config.yaml.** Grain must stay a static
  PNG (`public/grain.png`): SVG feTurbulence full-screen re-rendered every frame and stalled Chrome.
- [x] **UI replaced with the Keepsake design (2026-11-20)**: ported from the user's Keepsake Lovable project
  (`frontend/src/App.tsx`, `lib/booth.ts` frames + layouts A–E, `lib/sound.ts` tick/shutter, `assets/cut-*.png`).
  Same look, flow (start → layout → frame w/ live preview in slots → 3-2-1 shoot → review colour/B&W → QR) and
  sounds. Differences by design: camera = backend (MJPEG preview drawn into the canvas; each shot is a real
  backend capture, full-res originals used for the final composite); upload = our Drive via
  `POST /api/session/{id}/sheet` (PNG body), not Lovable's connector gateway; clicker keys mapped per step.
  The picture is composited in the browser, so the Pillow/`templates` frames and the Christmas theme
  (`theme/`, `frames/`, `scripts/build_frames.py`) are no longer used by the UI (kept, not deleted).
  Dev: `PHOTOBOOTH_CAMERA=mock` / `PHOTOBOOTH_DRIVE=0` env overrides. pytest 5/5.
- [x] AOG Sydney Christmas 2026 branding + Hope character (2026-11-20): title on all steps; `BRAND` in
  `lib/booth.ts` (frame captions); 2 "Story of Hope" frames (sage/ivory, red bow, Hope in caption). Hope =
  `src/hope/` — `<Hope mood size />` mascot from the OFFICIAL comms PNGs (`src/assets/hope/*.png`: neutral,
  side, back, happy, excited, curious, resting, sad). Source PNGs were sliced off-by-one (curious/sad were missing
  their left edge, which sat on excited/resting); `scripts/prepare_hope.py <folder>` re-stitches, removes stray
  fragments, and aligns all poses on a 600x600 canvas (feet y=500). Re-run it if comms sends new art.
  Animations in index.css (float/bob + idle turn-around via side/back, happy bounce+wiggle, excited jump+spin+
  particles, curious tilt+look, resting breathe, sad droop+tremble, cross-fade between poses). Preview: `/#hope`.
- [x] **Sony A7C II via USB Streaming (UVC) works (observed 2026-11-23)**: camera shows up as webcam "ILCE-7CM2";
  test photo captured through the app API at 1280x720 (user's cable limits it to 720p; accepted). gphoto2 does NOT see
  it in this mode. `camera.webcam_name` picks the camera by name (pyobjc AVFoundation; OpenCV indexes devices sorted
  by uniqueID — verified by matching frames to indices). Indices shift when an iPhone/Brio connects, so prefer the name.
  On-screen camera picker (frame step dropdown) → `GET /api/cameras`, `POST /api/camera/select`; choice saved to
  `camera_choice.json` (git-ignored), which overrides `webcam_name` on restart.
- [x] Screen orientation (2026-11-23): `screen.orientation` landscape | right | left; rotate button (top-right) or
  key O, saved to `display.json` (git-ignored). `frontend/src/Oriented.tsx` rotates the app 90° for a vertically
  mounted monitor and sets `data-tall`/`data-wide` → Tailwind `tall:`/`wide:` variants (index.css). **Don't use
  `md:`/`sm:` or vh/vw in App.tsx**: media queries see the un-rotated window; use `wide:`/`tall:`, `@min-[..]:`
  container queries, and `var(--app-w)`/`var(--app-h)`. macOS-rotated displays get the tall layout automatically.
- [x] Event mode = one server (2026-11-27): FastAPI serves the pre-built screen from `frontend/dist` (catch-all route
  registered LAST in main.py, so /api and /s win) at http://127.0.0.1:8000. `start.sh` rebuilds dist only when
  frontend source is newer; `DEV=1 ./start.sh` = Vite on :5173 with hot reload. start.sh puts /opt/homebrew/bin first
  on PATH: an old Node 16 in /usr/local/bin can't run TypeScript/Vite (ERR_UNKNOWN_FILE_EXTENSION). Screen is still
  localhost-only (LAN gets 403). After frontend edits in event mode, restart start.sh (or `npm run build`).
- [x] Clicker = ▲ prev · ▼ next · ■ confirm (2026-11-28, user's clicker: square, up, down, brightness buttons;
  square sends Tab per user). `keys.next/prev/confirm/cancel` in config.yaml (old `back` still read as `prev`);
  Shift+Tab = prev. Every step has a highlighted option; ▲▼ move it in on-screen top→bottom order, ■ presses it.
  Verified with a keyboard-only headless run (mock camera). **Real clicker keys not yet checked on /#diag.**
- [x] Camera hot-plug (2026-11-28): the server process never sees cameras plugged in after it started (AVFoundation
  needs a run loop; uvicorn has none), and OpenCV keeps a stale device list too. Fix: `fresh_video_devices()` lists
  cameras in a subprocess; a watchdog (every 10 s, only while the chosen webcam is failing) re-execs the server
  (`os.execv`, same PID → caffeinate/trap OK; max once per 2 min) when macOS has the camera again. Screen: frame step
  polls status while the camera is missing + "reconnect camera" button (`POST /api/camera/reconnect`, ■ on clicker).
  Restart verified (same PID, server back in ~3 s). Real Sony re-plug not yet observed.
- [x] Review (2026-12-05): colour (top) / B&W (bottom) buttons ARE the choice — no "get my photo" button. Highlight (▲▼) or mouse
  hover previews that style on the big picture; ■ / click picks it and goes straight to the QR (`doShare(pick)`).
  QR screen: small mouse-only "skip" button bottom-left (tabIndex -1, not a clicker option) + S key → start.
- [x] Feedback round (2026-12-02): clicker guide screen REMOVED; start screen shows the clicker drawing with "■ press to
  start" (`BoothBits.tsx` → `ClickerLegend`). Layout + frame lists are vertical (▲▼ = up/down, ■ = choose) with the
  legend beside them. Layouts = A, B, C only. Visible `StepTimer`s: `booth.choose_seconds` (15) on layout and on frame
  (time up = take the highlighted option / start shooting; paused while the camera is missing), `booth.qr_seconds` (20)
  on the QR screen. Shooting view = canvas cropped to the slot's exact shape (same crop as the final picture).
  History: start-screen link or key H → step `history` (`GET /api/history`: finished sheets newest first, QR = Drive
  link, else LAN link). Countdown timer: 3/5/10 s buttons on frame step / key T → `booth_settings.json`.
  **Frame designs = PNGs with transparent holes anywhere under `templates/`** (`services/frame_png.py`: finds holes on a
  300px mask, grows them 1 cell so photos hide under the art; 2x6 + 3 holes → A, 2x6 + 4 → B, 4x6 + 4 → C; others
  skipped + logged). `GET /api/custom-frames`; the screen uses a layout's PNG designs instead of the built-in frames
  (built-ins only when a layout has none). `600 x 1800 (3 frame)/design 1–3` → A (added 2026-12-02), `600 x 1800/design 1–3` → B, `1200 x 1800/design 4–6` → C. `/s/` now serves PNG sheets as PNG.
  Old Pillow `templates/<name>/layout.json` frames are gone (user replaced the folder); the loader skips folders
  without layout.json; the test now covers sheet upload + history + PNG frames instead. pytest 6/6.
- [x] Round 2 (2026-12-02): retake removed from review (clicker order colour → B&W → get my photo). Frame step
  rebuilt as 3 columns (Hope | live preview | cream card with vertical frame list + clicker legend, start/back under
  it); portrait = preview on top, list below. Camera picker + countdown pills moved to a small operator bar
  (bottom-right). `choose_seconds` = 25. `ScrapbookCorners` puts the cut-outs (assets/cut-*.png) in the corners
  of every screen except start (which keeps its own scrapbook sides).
- [x] Round 3 (2026-12-02): ONE choosing timer, `booth.choose_seconds` = 90, from entering "layout" (begin()) until the
  frame is chosen — a shared `chooseEnd` deadline passed to `StepTimer deadline=`; pushed on while the camera is
  missing/switching. Time up on layout → highlighted layout + auto-shoot once the frame screen is ready; on frame →
  shoot. Layout screen: rows of white-bordered layout thumbnails (sized from --app-h so 3 always fit) + text, big Hope
  beside, clicker legend fixed bottom-right half off-screen ("pointing at the screen"; bottom-right cut-outs hidden
  there). Frame screen: Hope sized to her column (ResizeObserver, no overlap with the preview); camera picker +
  countdown back in the right panel under start/back.
- [x] Round 4 (2026-12-02): layout screen back to the round-1 cream cards (thumbs sized from --app-h) + Hope corner.
  Clicker help from layout onwards = the small hint pill bottom-right (user likes it; `hint` = {arrows, up, confirm});
  the big ClickerLegend only on the start screen. Frame screen: camera picker in the title row, countdown pills + T key
  removed (countdown = booth_settings.json / config), preview full height with Hope (360) at its bottom-left, bigger
  frame thumbnails. Cancel while shooting: ▲ or the "cancel" button during a countdown → session cancelled (photos kept),
  back to frames with a fresh 90 s.
- [x] Round 5 (2026-12-05): timers in `timer_system.yaml` (choose_seconds 60 · countdown_seconds 5 · qr_seconds 20), read on
  every `/api/config` (refresh, no restart); overrides config.yaml booth values and the old saved countdown in booth_settings.json.
  Clicker back: "back" is the last option on layout (→ start) and frame (→ layout; the choosing timer keeps running). "look here ▲" tab
  top-centre on frame + shoot (camera above the screen). Share: no download / done buttons, the QR timer returns to start;
  while uploading a blurred full-screen "get your phone ready!" card; Drive failure shows the LAN QR (`lan_url` from the 502) + try again.
  Every screen is exactly the screen size (`h-[var(--app-h)]`, html/body overflow hidden, scroll bars hidden globally) —
  keep new content inside that; lists that may overflow scroll internally (no bar). Bigger glowing "look here!" tab;
  Hope (excited) under the phone card; share screen spread out (wider container, 22rem QR).
- [ ] Full guest run on webcam observed by user · DSLR run · custom frame PNGs · print support
