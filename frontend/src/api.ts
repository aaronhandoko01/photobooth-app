import type { CustomFrameInfo } from "./lib/booth";
/** Clicker keys. `back` = old config name for `prev`. */
export type Keys = { next: string[]; prev?: string[]; back?: string[]; confirm?: string[]; cancel: string[] };

export type Config = {
  event_name: string;
  photo_count: number;
  countdown_seconds: number;
  mirror?: boolean | null; // null = default (webcam mirrored)
  choose_seconds?: number; // time to pick a layout / a frame
  qr_seconds?: number; // time the QR stays up
  show_photo_seconds: number;
  auto_reset_seconds: number;
  preview: boolean;
  camera_source: string;
  keys: Keys;
  drive_enabled: boolean;
  theme: { title: string; kicker: string; subtitle: string };
};

export type CameraStatus = { connected: boolean; model: string | null; battery: string | null; message: string };

export type HistoryItem = { id: string; created: number; image: string; drive_url: string | null; lan_url: string };

export type CameraList = { switchable: boolean; current: string | null; cameras: string[] };

export type Session = {
  id: string;
  photos: (string | null)[];
  frame: string | null;
  strip_url: string | null;
  drive_status: "off" | "uploading" | "done" | "failed";
  drive_url: string | null;
  drive_error: string | null;
  lan_url: string;
  cancelled: boolean;
};

export type Frame = { name: string; title: string };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public lanUrl?: string) {
    super(message);
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, init);
  } catch {
    throw new ApiError(0, "offline", "Can't reach the photobooth server. Is the backend running?");
  }
  if (!r.ok) {
    let code = "error";
    let message = r.statusText;
    try {
      const j = await r.json();
      code = j.code ?? code;
      message = j.message ?? j.detail ?? message;
    } catch {
      /* not JSON */
    }
    throw new ApiError(r.status, code, message);
  }
  return r.json() as Promise<T>;
}

const post = <T,>(path: string, body?: unknown) =>
  req<T>(path, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });

export const api = {
  config: () => req<Config>("/api/config"),
  camera: () => req<CameraStatus>("/api/camera/status"),
  cameras: () => req<CameraList>("/api/cameras"),
  selectCamera: (name: string) => post<CameraStatus>("/api/camera/select", { name }),
  /** Restart the booth server so it sees a camera plugged in after it started. */
  setCountdown: (seconds: number) => post<{ countdown_seconds: number }>("/api/settings", { countdown_seconds: seconds }),
  setMirror: (mirror: boolean) => post<{ mirror: boolean }>("/api/settings", { mirror }),
  history: () => req<HistoryItem[]>("/api/history"),
  customFrames: () => req<CustomFrameInfo[]>("/api/custom-frames"),
  reconnectCamera: () => post<{ restarting: boolean }>("/api/camera/reconnect"),
  frames: () => req<Frame[]>("/api/frames"),
  start: (poses?: number) => post<Session>("/api/session/start", poses ? { poses } : undefined),
  session: (id: string) => req<Session>(`/api/session/${id}`),
  capture: (id: string, slot: number) => post<Session>(`/api/session/${id}/capture/${slot}`),
  generate: (id: string, frame: string) => post<Session>(`/api/session/${id}/generate`, { frame }),
  cancel: (id: string) => post<Session>(`/api/session/${id}/cancel`),
  framePreviewUrl: (id: string, frame: string) => `/api/session/${id}/preview/${frame}`,
  qrUrl: (id: string, bust: string) => `/api/session/${id}/qr.png?b=${encodeURIComponent(bust)}`,
  photoUrl: (id: string, slot: number, full = false) => `/api/session/${id}/photo/${slot}?full=${full ? 1 : 0}&t=${Date.now()}`,
  /** Upload the finished PNG; resolves with the public Drive link. */
  uploadSheet: async (id: string, png: Blob) => {
    let r: Response;
    try {
      r = await fetch(`/api/session/${id}/sheet`, { method: "POST", headers: { "Content-Type": "image/png" }, body: png });
    } catch {
      throw new ApiError(0, "offline", "Can't reach the photobooth server.");
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, j.code ?? "error", j.message ?? r.statusText, j.lan_url); // lan_url = same-wi-fi fallback QR
    return j as { link: string; lan_url: string };
  },
};
