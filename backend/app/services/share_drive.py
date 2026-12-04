"""Upload a finished strip to Google Drive and return a public 'anyone with link' URL.

Scope is drive.file: the app can only see files/folders it created. So it uploads
into its own folder ("Photobooth (app)"), which it tries to create inside the
user's target folder. If Google refuses (the app can't see a hand-made folder),
it creates the folder in My Drive and the operator drags it into the target
folder once; access is kept because the app still created it.
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path

import httplib2
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_httplib2 import AuthorizedHttp
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from googleapiclient.http import MediaFileUpload

log = logging.getLogger("share.drive")

SCOPES = ["https://www.googleapis.com/auth/drive.file"]
FOLDER_MIME = "application/vnd.google-apps.folder"


class DriveError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code  # no_credentials, auth_failed, sharing_blocked, upload_failed, offline


@dataclass
class ShareResult:
    file_id: str
    view_link: str      # opens Drive preview on the phone (use this in the QR)
    download_link: str  # direct download


class DriveSharer:
    def __init__(
        self,
        credentials_file: Path,
        token_file: Path,
        state_file: Path,
        target_folder_id: str | None,
        app_folder_name: str = "Photobooth (app)",
        timeout_seconds: float = 30,
    ):
        self.credentials_file = credentials_file
        self.token_file = token_file
        self.state_file = state_file
        self.target_folder_id = target_folder_id or None
        self.app_folder_name = app_folder_name
        self.timeout = timeout_seconds
        self._svc = None

    # ---------- auth ----------
    def _credentials(self, allow_browser: bool) -> Credentials:
        creds: Credentials | None = None
        if self.token_file.exists():
            creds = Credentials.from_authorized_user_file(str(self.token_file), SCOPES)
        if creds and creds.valid:
            return creds
        if creds and creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
                self._save_token(creds)
                return creds
            except Exception as e:  # revoked / expired refresh token (7-day Testing limit)
                log.warning("token refresh failed: %s", e)
                if not allow_browser:
                    raise DriveError("auth_failed", "Google login expired. Run: python scripts/drive_check.py") from e
        if not allow_browser:
            raise DriveError("auth_failed", "Not logged in to Google. Run: python scripts/drive_check.py")
        if not self.credentials_file.exists():
            raise DriveError("no_credentials", f"Missing {self.credentials_file.name} (OAuth Desktop client JSON).")
        flow = InstalledAppFlow.from_client_secrets_file(str(self.credentials_file), SCOPES)
        creds = flow.run_local_server(port=0, prompt="consent", access_type="offline")
        self._save_token(creds)
        return creds

    def _save_token(self, creds: Credentials) -> None:
        self.token_file.write_text(creds.to_json())
        self.token_file.chmod(0o600)

    def login(self, allow_browser: bool = True) -> None:
        creds = self._credentials(allow_browser)
        http = AuthorizedHttp(creds, http=httplib2.Http(timeout=self.timeout))
        self._svc = build("drive", "v3", http=http, cache_discovery=False)

    @property
    def svc(self):
        if self._svc is None:
            self.login(allow_browser=False)
        return self._svc

    def account_email(self) -> str:
        return self.svc.about().get(fields="user(emailAddress)").execute()["user"]["emailAddress"]

    # ---------- folders ----------
    def _state(self) -> dict:
        try:
            return json.loads(self.state_file.read_text())
        except (FileNotFoundError, json.JSONDecodeError):
            return {}

    def _save_state(self, state: dict) -> None:
        self.state_file.write_text(json.dumps(state, indent=2))

    def _folder_alive(self, folder_id: str) -> bool:
        try:
            f = self.svc.files().get(fileId=folder_id, fields="id,trashed").execute()
            return not f.get("trashed", False)
        except HttpError as e:
            if e.resp.status == 404:
                return False
            raise

    def _create_folder(self, name: str, parent: str | None) -> str:
        body: dict = {"name": name, "mimeType": FOLDER_MIME}
        if parent:
            body["parents"] = [parent]
        return self.svc.files().create(body=body, fields="id").execute()["id"]

    def app_folder(self) -> tuple[str, bool]:
        """Return (folder_id, placed_in_target). Creates it on first use."""
        state = self._state()
        fid = state.get("app_folder_id")
        # A folder made for a different target (drive.target_folder_id changed) is not reused.
        # (Old state files without "target_folder_id" count as a different target.)
        same_target = state.get("target_folder_id") == self.target_folder_id
        if fid and same_target and self._folder_alive(fid):
            return fid, self._in_target(fid)
        placed = False
        if self.target_folder_id:
            try:
                fid = self._create_folder(self.app_folder_name, self.target_folder_id)
                placed = True
            except HttpError as e:
                log.info("cannot create inside target folder (%s); creating in My Drive", e.resp.status)
        if not placed:
            fid = self._create_folder(self.app_folder_name, None)
        state = {"app_folder_id": fid, "target_folder_id": self.target_folder_id, "event_folders": {}}
        self._save_state(state)
        return fid, placed

    def _in_target(self, folder_id: str) -> bool:
        if not self.target_folder_id:
            return True
        f = self.svc.files().get(fileId=folder_id, fields="parents").execute()
        return self.target_folder_id in f.get("parents", [])

    def event_folder(self, event_name: str) -> str:
        app_id, _ = self.app_folder()
        state = self._state()
        events = state.setdefault("event_folders", {})
        fid = events.get(event_name)
        if fid and self._folder_alive(fid):
            return fid
        fid = self._create_folder(event_name, app_id)
        events[event_name] = fid
        self._save_state(state)
        return fid

    # ---------- upload ----------
    def upload(self, path: Path, event_name: str, name: str | None = None) -> ShareResult:
        try:
            folder = self.event_folder(event_name)
            mime = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
            media = MediaFileUpload(str(path), mimetype=mime, resumable=False)
            f = self.svc.files().create(
                body={"name": name or path.name, "parents": [folder]},
                media_body=media,
                fields="id,webViewLink",
            ).execute()
        except DriveError:
            raise
        except HttpError as e:
            raise DriveError("upload_failed", f"Drive upload failed ({e.resp.status}): {e}") from e
        except (OSError, httplib2.HttpLib2Error) as e:  # DNS failure, timeout, no network
            raise DriveError("offline", f"Cannot reach Google Drive: {e}") from e

        try:
            self.svc.permissions().create(
                fileId=f["id"], body={"type": "anyone", "role": "reader"}, fields="id"
            ).execute()
        except HttpError as e:
            # Typical on Workspace/school accounts whose admin blocks public links.
            raise DriveError(
                "sharing_blocked",
                f"Uploaded, but 'anyone with the link' was refused ({e.resp.status}). "
                "Use a personal Gmail account.",
            ) from e
        fid = f["id"]
        return ShareResult(
            file_id=fid,
            view_link=f["webViewLink"],
            download_link=f"https://drive.google.com/uc?export=download&id={fid}",
        )
