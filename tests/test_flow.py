"""Full booth flow with the mock camera, Drive off. Run: .venv/bin/pytest -q"""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    import app.main as m
    monkeypatch.setitem(m.cfg["camera"], "source", "mock")
    monkeypatch.setitem(m.cfg["drive"], "enabled", False)
    monkeypatch.setattr(m, "OUTPUT", tmp_path)
    with TestClient(m.app, client=("127.0.0.1", 5000)) as c:
        c.app_state = m.state
        m.state["camera"].delay = 0.01
        yield c


def test_full_flow(client):
    assert client.get("/api/camera/status").json()["connected"]
    s = client.post("/api/session/start").json()
    sid = s["id"]
    for i in range(4):
        r = client.post(f"/api/session/{sid}/capture/{i}")
        assert r.status_code == 200, r.text
    # retake keeps the old file
    s = client.post(f"/api/session/{sid}/capture/1").json()
    assert "photo-2-2.jpg" in s["photos"][1]
    sess = client.app_state["sessions"].get(sid)
    assert {"photo-2-1.jpg", "photo-2-2.jpg"} <= set(sess.history)
    # the screen composites the picture and sends it as a PNG (Drive is off → 502, saved locally anyway)
    from PIL import Image
    import io
    buf = io.BytesIO()
    Image.new("RGB", (600, 1800), "white").save(buf, "PNG")
    r = client.post(f"/api/session/{sid}/sheet", content=buf.getvalue())
    assert r.status_code in (200, 502), r.text
    lan = r.json()["lan_url"]
    hist = client.get("/api/history").json()
    assert hist and hist[0]["id"] == sid and hist[0]["lan_url"] == lan
    assert client.get(hist[0]["image"]).headers["content-type"] == "image/png"
    assert client.get(f"/api/session/{sid}/qr.png").status_code == 200
    share = lan.split("/s/")[1]
    g = client.get(f"/s/{share}")
    assert g.status_code == 200 and g.headers["content-type"] == "image/png"
    assert client.get("/s/not-a-real-id").status_code == 404


def test_capture_failure_and_disconnect(client):
    cam = client.app_state["camera"]
    sid = client.post("/api/session/start").json()["id"]
    cam.fail_every = 1
    r = client.post(f"/api/session/{sid}/capture/0")
    assert r.status_code == 503 and r.json()["code"] == "capture_failed"
    cam.fail_every, cam.connected = 0, False
    r = client.post(f"/api/session/{sid}/capture/0")
    assert r.status_code == 503 and r.json()["code"] == "not_found"
    assert not client.get("/api/camera/status").json()["connected"]


def test_generate_requires_all_photos(client):
    sid = client.post("/api/session/start").json()["id"]
    r = client.post(f"/api/session/{sid}/generate", json={"frame": "classic"})
    assert r.status_code == 400


def test_network_guest_blocked_from_admin():
    from fastapi.testclient import TestClient
    import app.main as m
    with TestClient(m.app, client=("192.168.1.50", 5000)) as c:
        assert c.get("/api/camera/status").status_code == 403
        assert c.get("/s/whatever").status_code == 404  # guest route reachable


def test_keepsake_flow_sheet_saved_even_if_drive_off(client):
    """Keepsake UI: N poses, browser posts the finished PNG; it's saved even when Drive is unavailable."""
    import io
    from PIL import Image
    s = client.post("/api/session/start", json={"poses": 3}).json()
    sid = s["id"]
    assert len(s["photos"]) == 3
    for i in range(3):
        assert client.post(f"/api/session/{sid}/capture/{i}").status_code == 200
    assert client.post(f"/api/session/{sid}/capture/3").status_code == 400  # only 3 poses
    assert client.get(f"/api/session/{sid}/photo/0?full=1").status_code == 200
    buf = io.BytesIO()
    Image.new("RGB", (600, 1800), "white").save(buf, "PNG")
    r = client.post(f"/api/session/{sid}/sheet", content=buf.getvalue(), headers={"Content-Type": "image/png"})
    assert r.status_code == 502 and r.json()["code"] == "upload_failed"  # Drive disabled in tests
    sess = client.app_state["sessions"].get(sid)
    assert sess.strip == "sheet-1.png" and (client.app_state["sessions"].path(sid) / "sheet-1.png").exists()
    assert client.post(f"/api/session/{sid}/sheet", content=b"not a png").status_code == 400


def test_png_frames_detected(tmp_path):
    from PIL import Image, ImageDraw
    from app.services.frame_png import scan_frames
    im = Image.new("RGBA", (1200, 1800), (120, 20, 30, 255))
    d = ImageDraw.Draw(im)
    for x, y in ((40, 40), (615, 40), (40, 730), (615, 730)):
        d.rectangle([x, y, x + 544, y + 659], fill=(0, 0, 0, 0))
    (tmp_path / "sub").mkdir()
    im.save(tmp_path / "sub" / "card.png")
    Image.new("RGB", (600, 1800), "white").save(tmp_path / "flat.png")
    found = {f.file: f for f in scan_frames(tmp_path)}
    assert found["sub/card.png"].layout == "C" and len(found["sub/card.png"].slots) == 4
    assert found["flat.png"].layout is None and found["flat.png"].problem
