Start the booth:
cd ~/Documents/MASTERS/PROJECT/GMS/GMS_app/photobooth
./start.sh
(opens full-screen at http://127.0.0.1:8000 — stop with Ctrl+C in the terminal)

  KIOSK=0 ./start.sh   same booth, but doesn't open Chrome full-screen (open http://127.0.0.1:8000 yourself)
  DEV=1 ./start.sh     for editing the screen, live reload at http://127.0.0.1:5173

Timers: edit timer_system.yaml (choose layout+frame, countdown per photo, QR time), save, refresh the screen (Cmd+R).

Admin keys (on the Mac keyboard — not on the clicker):
  H   past photos + their QR codes (from the start or QR screen), for guests who missed the timer.
      ▲▼ pick the photo, the QR shows next to it; ■ / back = start screen (goes back by itself after 60 s)
  S   skip the QR screen, back to start (also the small "skip" button bottom-left, click it with the mouse)
  M   mirror on/off (also the "mirror" button on the choose-your-frame screen). Default off.
  O   rotate the screen (landscape / portrait)

After connecting the camera (Sony A7C II):
1. On the camera: turn it on, plug USB-C into the Mac (directly, no hub),
   Menu -> USB Connection Mode = USB Streaming  (screen shows "USB Streaming")
2. Check the Mac sees it:
   cd ~/Documents/MASTERS/PROJECT/GMS/GMS_app/photobooth
   .venv/bin/python scripts/list_cameras.py
   -> should list "Sony A7C II  <- booth uses this"
   (if another camera has the arrow: start the booth, go to "choose your frame",
    pick Sony A7C II in the camera dropdown — it's remembered after that)
3. Booth already running? No need to restart: it reconnects by itself within ~10 s,
   or press "reconnect camera" (■ on the clicker) on the frame screen.
   (list_cameras.py only looks, it never opens the camera, so it's safe to run any time)

Restart Drive connection:
cd ~/Documents/MASTERS/PROJECT/GMS/GMS_app/photobooth
.venv/bin/python scripts/drive_check.py
