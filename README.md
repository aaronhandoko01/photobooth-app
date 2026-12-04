# Photobooth (local)

See [PLAN.md](PLAN.md) for the full roadmap. **Current stage: Phase 1, camera feasibility.**

## Run the booth
```bash
./start.sh                 # booth at http://127.0.0.1:8000, opens Chrome kiosk (KIOSK=0 = normal window, DEV=1 = Vite dev server :5173)
```
Camera source, countdown, keys, event name: `config.yaml` (restart after editing).
Clicker key check: http://127.0.0.1:8000/#diag · Tests: `.venv/bin/pytest -q`
Exit kiosk mode: Cmd+Q.

**Theme / frames:** edit `theme:` (title, kicker, subtitle, date) and `event_name` in `config.yaml`, then
with the booth running: `.venv/bin/python scripts/build_frames.py` (first time: `.venv/bin/pip install -r backend/requirements-dev.txt`).
Frame designs: `frontend/src/frames/FrameArt.tsx`. Or drop your own 600×1800 PNG with transparent photo holes
into `templates/<name>/frame.png` + a `layout.json` with `"slots"` and `"draw_footer": false`.

## Setup (macOS, Apple Silicon)
```bash
brew install gphoto2
cd photobooth
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
python scripts/camera_check.py mock      # sanity check, no camera needed
```

## Camera settings (do this before every hardware test)
Menu names differ slightly between firmware versions. Use the closest match.

**Both cameras**
- Battery charged. Use a **data** USB cable, not a charge-only one, in the camera's USB-C port.
- File Format: **JPEG** (RAW+JPEG works too; the script keeps both files).
- JPEG size: L or M. M is faster to transfer and still plenty for a 2×6 strip.
- Focus: **AF-S** with *AF-S Priority Set = Release*, or **MF** with focus pre-set at the guest
  spot. Otherwise, if AF can't lock, the shutter won't fire and gphoto2 times out.
- Turn off: Ctrl w/ Smartphone / Bluetooth remote, auto power-off (set it to max), Auto Review.

**A7 III (ILCE-7M3)**
- Setup (toolbox) → **USB Connection → PC Remote**
- Setup → **PC Remote Settings → Still Img. Save Dest. → PC Only** (or *PC+Camera* to also
  keep a copy on the SD card. Recommended as a backup.)

**A7C II (ILCE-7CM2)**
- Network → Transfer/Remote → **PC Remote Function → PC Remote: On**
- **PC Remote Cnct Method: USB**
- **Still Img. Save Dest.: PC Only** or **PC+Camera**
- Setup → USB → **USB Connection Mode: Remote Shooting** (or *Select When Connect*, then
  pick Remote Shooting on the camera when it asks)

Then plug in the camera, turn it on, and confirm the screen shows a PC Remote / connected icon.

## Hardware tests (run in this order)
```bash
gphoto2 --version                        # libgphoto2 version, matters for A7C II support
gphoto2 --auto-detect                    # expect: "Sony Alpha-A7 III ... usb:XXX,YYY"
gphoto2 --summary | head -30
python scripts/camera_check.py detect
python scripts/camera_check.py capture   # 1 shot -> output/test/
python scripts/camera_check.py burst 4   # 4 shots back-to-back (the real booth workload)
python scripts/camera_check.py preview   # does USB live view work?
```
Expected `burst 4` output:
```
[1/4] OK 20261120-181409-1.jpg 6800 KB in 2.9s
...
4/4 succeeded. Files in .../output/test
```
Live view over USB (optional extra check): `gphoto2 --capture-movie=5s --stdout > out.mjpg`.
If it fails, the fallback is camera HDMI out → USB capture card, read by the browser as a webcam.

## Troubleshooting
| Symptom | Fix |
|---|---|
| `Could not claim the USB device` | macOS grabbed the camera. The adapter runs `killall PTPCamera ptpcamerad` automatically. Also quit Photos, Image Capture, Imaging Edge and Lightroom. |
| `--auto-detect` lists nothing | Wrong USB mode (must be PC Remote, not Mass Storage/MTP). Try another cable or port, avoid hubs, power-cycle the camera. |
| Detected but capture times out | Focus couldn't lock: switch to MF or set AF-S priority to Release. Also check Save Dest isn't "Camera Only". |
| `no_jpeg` error | File format is RAW only. Set JPEG or RAW+JPEG. |
| Works once, then fails | Note how long each shot takes. Turn off Auto Review. Make sure the battery isn't in power-saving. Run with `-v` and send the log. |
| A7C II not detected at all | Check `gphoto2 --list-cameras \| grep -i 7C`. If it's missing, this libgphoto2 build doesn't know the model, and we look at Sony's Camera Remote SDK instead. |

## Layout
```
backend/app/camera/   base.py (interface) · gphoto.py (real) · mock.py (fake)
scripts/              camera_check.py (Phase 1 tests)
output/               photos (git-ignored)
```
