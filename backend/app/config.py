"""Loads config.yaml once. Plain dict access keeps it simple."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]  # photobooth/


def load_config(path: Path | None = None) -> dict[str, Any]:
    cfg = yaml.safe_load((path or ROOT / "config.yaml").read_text())
    # Dev/test overrides without editing config.yaml, e.g. PHOTOBOOTH_CAMERA=mock
    if os.environ.get("PHOTOBOOTH_CAMERA"):
        cfg["camera"]["source"] = os.environ["PHOTOBOOTH_CAMERA"]
    if os.environ.get("PHOTOBOOTH_DRIVE") == "0":
        cfg.setdefault("drive", {})["enabled"] = False
    return cfg
