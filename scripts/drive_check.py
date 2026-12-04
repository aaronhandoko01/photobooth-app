#!/usr/bin/env python3
"""Google Drive check: log in, set up the app folder, upload a test image, show a QR.

Run before every event (also renews the login if it expired):
  python scripts/drive_check.py
"""
from __future__ import annotations

import logging
import sys
import time
from pathlib import Path

import qrcode
import yaml
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.services.share_drive import DriveError, DriveSharer  # noqa: E402


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    cfg = yaml.safe_load((ROOT / "config.yaml").read_text())
    d = cfg["drive"]
    sharer = DriveSharer(
        credentials_file=ROOT / d["credentials_file"],
        token_file=ROOT / d["token_file"],
        state_file=ROOT / d["state_file"],
        target_folder_id=d.get("target_folder_id"),
        app_folder_name=d.get("app_folder_name", "Photobooth (app)"),
        timeout_seconds=d.get("timeout_seconds", 30),
    )
    try:
        print("1) Logging in (a browser opens the first time)...")
        sharer.login(allow_browser=True)
        print(f"   OK, signed in as {sharer.account_email()}")

        print("2) App folder...")
        fid, placed = sharer.app_folder()
        print(f"   OK https://drive.google.com/drive/folders/{fid}")
        if not placed:
            print(
                f"   ACTION NEEDED: '{d['app_folder_name']}' was created in My Drive.\n"
                f"   Drag it into your folder https://drive.google.com/drive/folders/{d['target_folder_id']}\n"
                "   then run this script again (it will say 'inside your folder')."
            )
        else:
            print("   Inside your folder.")

        print("3) Uploading test image...")
        out = ROOT / "output" / "test"
        out.mkdir(parents=True, exist_ok=True)
        img_path = out / "drive_test.jpg"
        img = Image.new("RGB", (600, 1800), (240, 190, 70))
        ImageDraw.Draw(img).text((40, 40), time.strftime("Drive test %Y-%m-%d %H:%M:%S"), fill="black")
        img.save(img_path, "JPEG", quality=90)
        t0 = time.monotonic()
        res = sharer.upload(img_path, cfg.get("event_name", "Test Event"), name=f"drive-test-{int(time.time())}.jpg")
        print(f"   OK in {time.monotonic() - t0:.1f}s")
        print(f"   View:     {res.view_link}")
        print(f"   Download: {res.download_link}")

        print("4) QR code (scan with your phone, using mobile data to be sure it's public):")
        qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, border=2)
        qr.add_data(res.view_link)
        qr.print_ascii(invert=True)
        qr.make_image().save(out / "drive_test_qr.png")
        print(f"   Also saved: {out / 'drive_test_qr.png'}")
        return 0
    except DriveError as e:
        print(f"ERROR ({e.code}): {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
