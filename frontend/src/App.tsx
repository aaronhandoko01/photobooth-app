/**
 * Keepsake photobooth UI (ported from the Keepsake Lovable project: same look, flow and sounds).
 * Differences under the hood:
 *  - camera = our backend (webcam or Sony DSLR via gphoto2), not the browser's getUserMedia;
 *    live view is the backend MJPEG stream, each shot is a real capture saved on the Mac.
 *  - "Get my photo" uploads to OUR Google Drive (backend /api/session/:id/sheet), not Lovable's gateway.
 *  - presentation-clicker keys work on every step (useClicker), invisible to mouse users.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Camera, SkipForward, Users, Maximize, Minimize, RefreshCw, FlipHorizontal2, RotateCw } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api, ApiError, type CameraList, type CameraStatus, type Config, type HistoryItem } from "./api";
import { FRAMES, LAYOUTS, drawCover, pngFrame, renderSheet, sheetFor, type FrameStyle, type Layout } from "./lib/booth";
import { cn } from "./lib/utils";
import { ORIENTATION_LABEL, nextOrientation, useOrientation } from "./lib/orientation";
import { useTall } from "./Oriented";
import { playShutter, playTick } from "./lib/sound";
import { useClicker, type Action } from "./useClicker";
import { ClickerLegend, StepTimer } from "./BoothBits";
import { Hope, HopeSays, HopeWithBubble } from "./hope/Hope";
import { preloadHopeArt, type HopeMood } from "./hope/shape";
import cutKey from "./assets/cut-key.png";
import cutLace from "./assets/cut-lace.png";
import cutDenim from "./assets/cut-denim.png";
import cutFlower from "./assets/cut-flower.png";
import cutPolaroid from "./assets/cut-polaroid.png";
import cutLetter from "./assets/cut-letter.png";
import cutStamp from "./assets/cut-stamp.png";

type Filter = "color" | "bw";
type Step = "start" | "history" | "layout" | "frame" | "shoot" | "review" | "share";

function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function App() {
  const liveRef = useRef<HTMLImageElement>(null); // hidden MJPEG <img> from the backend camera
  const [frame, setFrame] = useState<FrameStyle>(FRAMES[0]!);
  const [layout, setLayout] = useState<Layout>(LAYOUTS[0]!);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const takenRef = useRef<HTMLImageElement[]>([]);
  const [filter, setFilter] = useState<Filter>("color");
  const [rawShots, setRawShots] = useState<string[]>([]); // full-res photo URLs on the backend
  const [result, setResult] = useState<string | null>(null); // composited PNG (data URL)
  const [countdown, setCountdown] = useState<number | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [liveOk, setLiveOk] = useState(false);
  const [cameraLabel, setCameraLabel] = useState<string>("");
  const [cameraList, setCameraList] = useState<CameraList | null>(null);
  const [switching, setSwitching] = useState(false);
  const [previewKey, setPreviewKey] = useState(0); // bump to restart the MJPEG stream after a camera switch
  const [reconnecting, setReconnecting] = useState(false);
  const [variants, setVariants] = useState<Record<Filter, string> | null>(null); // colour + B&W previews
  const busyRef = useRef(false);
  const cancelShootRef = useRef(false); // ▲ / "cancel" during the countdown → back to the frames
  const [step, setStep] = useState<Step>("start");
  const [flash, setFlash] = useState(false);
  const [shotIndex, setShotIndex] = useState(0);
  const [justTaken, setJustTaken] = useState<string | null>(null); // last photo, shown big for a moment
  const [shootError, setShootError] = useState<{ message: string; from: number } | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [lanLink, setLanLink] = useState<string | null>(null); // Drive failed: same-wi-fi link instead
  const [frameBack, setFrameBack] = useState(false); // clicker highlight is on "back" (below the frame list)
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(false);
  const [isFull, setIsFull] = useState(false);
  const [cfg, setCfg] = useState<Config | null>(null);
  // Presentation clicker: once used, show a gold outline on the option the ▶ button will press.
  const [clicker, setClicker] = useState(true); // gold outline visible from the start (guests use the clicker)
  const [layoutFocus, setLayoutFocus] = useState(0);
  const [reviewFocus, setReviewFocus] = useState(3); // 3 colour button · 4 B&W button (highlight = preview)
  const [shootFocus, setShootFocus] = useState(0); // after a failed shot: 0 try again · 1 back
  const cancelArmed = useRef(0);
  // Frame designs from photobooth/frames/*.png (replace the built-in frames for their layout)
  const [customFrames, setCustomFrames] = useState<FrameStyle[]>([]);
  // Past pictures, so a guest who missed the QR can scan it again (step "history")
  const [historyItems, setHistoryItems] = useState<HistoryItem[] | null>(null);
  const [historyFocus, setHistoryFocus] = useState(0);
  const frameButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  // What the big shooting view shows: the slot being shot (its exact crop) and the photo just taken
  const shootView = useRef<{ slot: number; taken: HTMLImageElement | null }>({ slot: 0, taken: null });
  const shootCanvas = useRef<HTMLCanvasElement>(null);
  // One choosing timer from "layout" until the frame is chosen (performance.now() deadline)
  const [chooseEnd, setChooseEnd] = useState(0);
  const autoShoot = useRef(false); // time ran out on the layout screen → shoot as soon as the frame screen is ready
  // Countdown before each photo (seconds); starts from config, changed with the timer button / key T
  const [timer, setTimer] = useState(3);

  const tall = useTall(); // portrait screen layout
  const chooseSeconds = cfg?.choose_seconds ?? 90; // ONE timer: layout + frame together
  const qrSeconds = cfg?.qr_seconds ?? 20;
  const orientation = useOrientation();
  const shotsNeeded = layout.poses;
  const frameList = useMemo(() => {
    const own = customFrames.filter((f) => f.layoutId === layout.id);
    return own.length ? own : FRAMES;
  }, [customFrames, layout]);
  const sheet = useMemo(() => sheetFor(layout, frame), [layout, frame]); // what is actually drawn
  // A frame belongs to one layout's list; switching layout picks that list's first frame.
  useEffect(() => {
    if (!frameList.includes(frame)) setFrame(frameList[0]!);
  }, [frameList, frame]);
  // Flip left↔right (selfie view). Default: off. Operator toggle on the frame screen (or key M), saved.
  const [mirrorSet, setMirrorSet] = useState<boolean | null>(null);
  const mirror = mirrorSet ?? cfg?.mirror ?? false; // default OFF (true camera view; writing reads correctly)
  const toggleMirror = () => {
    const next = !mirror;
    setMirrorSet(next);
    api.setMirror(next).catch(() => {});
  };
  useEffect(() => {
    const onM = (e: KeyboardEvent) => {
      if ((e.key === "m" || e.key === "M") && !e.repeat && !busyRef.current) toggleMirror();
    };
    window.addEventListener("keydown", onM);
    return () => window.removeEventListener("keydown", onM);
  });
  const previewEnabled = cfg?.preview ?? true;

  useEffect(() => {
    document.title = "AOG Sydney Christmas 2026 — Photobooth";
    preloadHopeArt();
    api.customFrames()
      .then((list) =>
        Promise.all(
          list.filter((f) => f.layout && !f.problem).map((f) => loadImage(`/api/custom-frames/${encodeURIComponent(f.file)}`).then((img) => pngFrame(f, img))),
        ),
      )
      .then(setCustomFrames)
      .catch(() => setCustomFrames([]));
    api.config().then((c) => { setCfg(c); setTimer(c.countdown_seconds); }).catch(() => setCameraError("Can't reach the photobooth server. Is the backend running?"));
  }, []);

  // Camera status (label + errors) whenever we enter the frame step
  const checkCamera = useCallback(async () => {
    try {
      const s: CameraStatus = await api.camera();
      setCameraLabel(s.model ?? "Camera");
      setCameraError(s.connected ? null : "Couldn't access your camera. " + s.message);
    } catch {
      setCameraError("Can't reach the photobooth server. Is the backend running?");
    }
    api.cameras().then(setCameraList).catch(() => setCameraList(null));
  }, []);

  /** After a server restart: wait until it answers again (max ~20 s). */
  const waitForServer = async () => {
    await sleep(1200);
    for (let i = 0; i < 20; i++) {
      try {
        await api.config();
        return;
      } catch {
        await sleep(1000);
      }
    }
  };
  const reconnectCamera = async () => {
    if (reconnecting) return;
    setReconnecting(true);
    setLiveOk(false);
    try {
      await api.reconnectCamera().catch(() => {});
      await waitForServer();
      await checkCamera();
    } finally {
      setPreviewKey((k) => k + 1);
      setReconnecting(false);
    }
  };
  // While the camera is missing on the frame screen, keep checking (the server also reconnects by itself
  // once the camera is plugged back in); restart the live preview as soon as it's back.
  const hadCameraError = useRef(false);
  useEffect(() => {
    if (cameraError) hadCameraError.current = true;
    else if (hadCameraError.current) {
      hadCameraError.current = false;
      setPreviewKey((k) => k + 1);
    }
    if (step !== "frame" || !cameraError || reconnecting) return;
    const t = setInterval(() => void checkCamera(), 4000);
    return () => clearInterval(t);
  }, [step, cameraError, reconnecting, checkCamera]);

  const switchCamera = async (name: string) => {
    setSwitching(true);
    setLiveOk(false);
    try {
      const s = await api.selectCamera(name);
      if ((s as { restarting?: boolean }).restarting) {
        await waitForServer();
        await checkCamera();
        return;
      }
      setCameraLabel(s.model ?? name);
      setCameraError(s.connected ? null : "Couldn't access your camera. " + s.message);
    } catch (e) {
      setCameraError("Couldn't switch camera. " + (e instanceof Error ? e.message : ""));
    } finally {
      setPreviewKey((k) => k + 1);
      setSwitching(false);
      api.cameras().then(setCameraList).catch(() => setCameraList(null));
    }
  };
  useEffect(() => {
    if (step === "frame") void checkCamera();
  }, [step, checkCamera]);

  useEffect(() => {
    const on = () => setIsFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  /** Composite the final PNG from raw shots + layout + frame + filter. */
  const composite = useCallback(
    async (shots: string[], f: FrameStyle, L: Layout, fil: Filter): Promise<string> => {
      const images = await Promise.all(shots.map(loadImage));
      const S = sheetFor(L, f);
      const canvas = document.createElement("canvas");
      canvas.width = S.w;
      canvas.height = S.h;
      renderSheet(
        canvas.getContext("2d")!,
        S,
        f,
        (i) => {
          const img = images[i];
          return img ? { src: img, w: img.naturalWidth, h: img.naturalHeight, mirror } : null;
        },
        fil === "bw",
      );
      return canvas.toDataURL("image/png");
    },
    [mirror],
  );

  // Live preview: draw the sheet with the camera in every slot not yet taken
  useEffect(() => {
    if (step !== "frame" && step !== "shoot") return;
    let raf = 0;
    const draw = () => {
      const c = previewRef.current;
      const v = liveRef.current;
      if (c) {
        if (c.width !== sheet.w) c.width = sheet.w;
        if (c.height !== sheet.h) c.height = sheet.h;
        const live = v && liveOk && v.naturalWidth > 0 ? v : null;
        renderSheet(
          c.getContext("2d")!,
          sheet,
          frame,
          (i) => {
            const t = takenRef.current[i];
            if (t) return { src: t, w: t.naturalWidth, h: t.naturalHeight, mirror };
            return live ? { src: live, w: live.naturalWidth, h: live.naturalHeight, mirror } : null;
          },
          false,
        );
      }
      // Big shooting view = exactly the crop of the slot being shot (no surprises in the final picture)
      const sc = shootCanvas.current;
      if (sc) {
        const r = sheet.slots[Math.min(shootView.current.slot, sheet.slots.length - 1)]!;
        if (sc.width !== Math.round(r.w)) sc.width = Math.round(r.w);
        if (sc.height !== Math.round(r.h)) sc.height = Math.round(r.h);
        const ctx = sc.getContext("2d")!;
        const t = shootView.current.taken;
        const live = v && liveOk && v.naturalWidth > 0 ? v : null;
        const src = t ?? live;
        const box = { x: 0, y: 0, w: sc.width, h: sc.height };
        if (src) drawCover(ctx, src, t ? t.naturalWidth : live!.naturalWidth, t ? t.naturalHeight : live!.naturalHeight, box, mirror, false);
        else {
          ctx.fillStyle = "#2b1d1f";
          ctx.fillRect(0, 0, sc.width, sc.height);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [step, sheet, frame, mirror, liveOk]);

  // Re-composite when filter changes after shots exist
  useEffect(() => {
    if (variants) setResult(variants[filter]);
    else if (rawShots.length === shotsNeeded) void composite(rawShots, frame, layout, filter).then(setResult);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  // Back from the camera to the frames: the choosing timer continues with the time that was left when
  // "start" was pressed; if that was (nearly) used up, guests get MIN_BACK_SECONDS to pick again.
  const MIN_BACK_SECONDS = 15;
  const shootStartedAt = useRef(0);
  const resumeChoosing = useCallback(() => {
    setChooseEnd((end) => performance.now() + Math.max(end - shootStartedAt.current, MIN_BACK_SECONDS * 1000));
  }, []);

  /** Shoot all poses (or resume from `from` after a failed capture). */
  const runShoot = useCallback(
    async (from = 0) => {
      if (busyRef.current || countdown !== null) return;
      busyRef.current = true;
      cancelShootRef.current = false;
      setShootError(null);
      setResult(null);
      setStep("shoot");
      try {
        if (from === 0) {
          shootStartedAt.current = performance.now();
          takenRef.current = [];
          setShotIndex(0);
          sessionRef.current = (await api.start(shotsNeeded)).id;
        }
        const sid = sessionRef.current!;
        for (let i = from; i < shotsNeeded; i++) {
          shootView.current = { slot: i, taken: null };
          // countdown N..1 (can be cancelled until the shutter fires)
          for (let n = timer; n >= 1; n--) {
            setCountdown(n);
            await sleep(1000);
            if (cancelShootRef.current) break;
          }
          if (cancelShootRef.current) {
            void api.cancel(sid).catch(() => {}); // photos already taken stay on disk
            takenRef.current = [];
            setShotIndex(0);
            shootView.current = { slot: 0, taken: null };
            resumeChoosing(); // time left (at least 15 s) to pick again
            setStep("frame");
            return;
          }
          setCountdown(null);
          setShotIndex(i + 1);
          playShutter();
          setFlash(true);
          setTimeout(() => setFlash(false), 250);
          try {
            await api.capture(sid, i); // resolves once the photo is saved on the Mac
            const taken = await loadImage(api.photoUrl(sid, i));
            takenRef.current = [...takenRef.current.slice(0, i), taken];
            setJustTaken(taken.src);
            shootView.current = { slot: i, taken };
          } catch (e) {
            setShootError({ message: e instanceof Error ? e.message : String(e), from: i });
            return;
          }
          await sleep((cfg?.show_photo_seconds ?? 1.5) * 1000);
          setJustTaken(null);
          shootView.current = { slot: Math.min(i + 1, shotsNeeded - 1), taken: null };
          if (i < shotsNeeded - 1) await sleep(300);
        }
        const shots = Array.from({ length: shotsNeeded }, (_, i) => api.photoUrl(sid, i, true));
        setRawShots(shots);
        const [color, bw] = await Promise.all([composite(shots, frame, layout, "color"), composite(shots, frame, layout, "bw")]);
        setVariants({ color, bw });
        setResult(filter === "bw" ? bw : color);
        setStep("review");
      } catch (e) {
        setShootError({ message: e instanceof Error ? e.message : String(e), from: 0 });
      } finally {
        setCountdown(null);
        setJustTaken(null);
        busyRef.current = false;
      }
    },
    [countdown, shotsNeeded, composite, frame, layout, filter, cfg, timer, resumeChoosing],
  );

  const reset = useCallback(() => {
    setResult(null);
    setVariants(null);
    setRawShots([]);
  }, []);

  /** Upload + show the QR. `pick` = the style just chosen on the review screen (its picture is used right away,
   *  without waiting for `result` to catch up); without it (try again) the current picture is re-sent. */
  const doShare = useCallback(async (pick?: Filter) => {
    const img = pick && variants ? variants[pick] : result;
    if (!img || !sessionRef.current) return;
    if (pick) { setFilter(pick); setResult(img); }
    setStep("share");
    setUploading(true);
    setUploadError(false);
    setShareLink(null);
    setLanLink(null);
    try {
      const blob = await (await fetch(img)).blob();
      const r = await api.uploadSheet(sessionRef.current, blob);
      setShareLink(r.link);
    } catch (e) {
      if (e instanceof ApiError && e.lanUrl) setLanLink(e.lanUrl);
      setUploadError(true);
    } finally {
      setUploading(false);
    }
  }, [result, variants]);

  const finish = useCallback(() => {
    reset();
    setShareLink(null);
    setLanLink(null);
    setUploadError(false);
    setShootError(null);
    setFilter("color");
    takenRef.current = [];
    sessionRef.current = null;
    setStep("start");
  }, [reset]);

  // The share screen has no "done": its visible timer (qr_seconds) always takes guests back to the start.

  const begin = () => {
    setLayoutFocus(0);
    autoShoot.current = false;
    setChooseEnd(performance.now() + chooseSeconds * 1000);
    setStep("layout");
  };
  /** Back with the clicker / back button. The choosing timer keeps running (back to layout doesn't reset it). */
  const goBack = (to: Step) => {
    if (to === "layout") setLayoutFocus(Math.max(0, LAYOUTS.findIndex((L) => L.id === layout.id)));
    setStep(to);
  };
  const openHistory = () => {
    setHistoryItems(null);
    setHistoryFocus(0);
    setStep("history");
    api.history().then(setHistoryItems).catch(() => setHistoryItems([]));
  };
  // Admin only (keyboard, not on the clicker): H opens the past QR codes — from the start or QR screen.
  // S skips the QR screen (back to start) once the QR is there — same as the small "skip" button.
  useEffect(() => {
    const onH = (e: KeyboardEvent) => {
      if ((e.key === "h" || e.key === "H") && !e.repeat && (step === "start" || step === "share") && !busyRef.current) openHistory();
      if ((e.key === "s" || e.key === "S") && !e.repeat && step === "share" && !uploading) finish();
    };
    window.addEventListener("keydown", onH);
    return () => window.removeEventListener("keydown", onH);
  });
  /** Choosing time ran out: take the highlighted layout / frame and start shooting. */
  const chooseTimeUp = () => {
    if (step === "layout") {
      setLayout(LAYOUTS[Math.min(layoutFocus, LAYOUTS.length - 1)]!); // "back" highlighted → first layout
      autoShoot.current = true;
      setStep("frame");
    } else if (step === "frame" && !cameraError && !busyRef.current) void runShoot();
  };
  // ...once the frame screen has the right frame list for that layout and the camera works.
  useEffect(() => {
    if (step !== "frame" || !autoShoot.current || cameraError || !frameList.includes(frame)) return;
    autoShoot.current = false;
    void runShoot();
  }, [step, frame, frameList, cameraError, runShoot]);
  // The timer stands still while the camera is missing / switching: push the deadline on by the paused time.
  const choosePaused = step === "frame" && (!!cameraError || switching || reconnecting);
  const pausedSince = useRef<number | null>(null);
  useEffect(() => {
    if (choosePaused) pausedSince.current = performance.now();
    else if (pausedSince.current !== null) {
      const d = performance.now() - pausedSince.current;
      pausedSince.current = null;
      setChooseEnd((e) => e + d);
    }
  }, [choosePaused]);

  // ---------- presentation clicker / keyboard ----------
  const onKey = (a: Action) => {
    if (a === "cancel") {
      if (step === "start" || busyRef.current) return;
      const now = performance.now();
      if (now - cancelArmed.current < 2000) finish();
      cancelArmed.current = now;
      return;
    }
    if (step === "shoot" && busyRef.current) {
      if (a === "prev" && countdown !== null) cancelShootRef.current = true; // ▲ = cancel
      return;
    }
    if (busyRef.current) return;
    setClicker(true);
    playTick();
    const step1 = a === "next" ? 1 : a === "prev" ? -1 : 0; // ▼ / ▲
    const cycle = (i: number, n: number) => (i + step1 + n) % n;
    switch (step) {
      case "start": // only one button: any press starts
        begin();
        break;
      case "history": // ▲▼ browse past pictures, ■ back to start
        if (step1 && historyItems?.length) setHistoryFocus((i) => cycle(i, historyItems.length));
        else if (!step1) setStep("start");
        break;
      case "layout": // ▲▼ layouts A, B, C, then "back" (to start); ■ chooses
        if (step1) setLayoutFocus((i) => cycle(i, LAYOUTS.length + 1));
        else if (layoutFocus >= LAYOUTS.length) goBack("start");
        else { setLayout(LAYOUTS[layoutFocus]!); setStep("frame"); }
        break;
      case "frame": { // ▲▼ change the frame (live preview shows it), then "back"; ■ starts shooting / goes back
        const n = frameList.length;
        if (step1) {
          const next = cycle(frameBack ? n : Math.max(0, frameList.indexOf(frame)), n + 1);
          setFrameBack(next === n);
          if (next < n) setFrame(frameList[next]!);
        } else if (frameBack) goBack("layout");
        else if (cameraError) void reconnectCamera();
        else void runShoot();
        break;
      }
      case "shoot":
        if (!shootError) break;
        if (step1) setShootFocus((i) => cycle(i, 2));
        else if (shootFocus === 0) void runShoot(shootError.from);
        else { setShootError(null); resumeChoosing(); setStep("frame"); }
        break;
      case "review": { // colour (top) / B&W (bottom): ▲▼ preview it on the big picture, ■ = choose it → QR
        if (step1) {
          const next = reviewFocus === 3 ? 4 : 3;
          setReviewFocus(next);
          setFilter(next === 3 ? "color" : "bw");
        } else void doShare(reviewFocus === 3 ? "color" : "bw");
        break;
      }
      case "share": // no "done" (the timer goes back to start); ■ = try again after a failed upload
        if (!step1 && uploadError && !uploading) void doShare();
        break;
    }
  };
  useClicker(cfg?.keys ?? null, onKey);

  // New screen → the clicker highlight starts on the main action again.
  // Keep the highlighted frame visible in the (scrolling) vertical list.
  useEffect(() => {
    frameButtons.current[frame.id]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [frame]);
  useEffect(() => {
    setReviewFocus(3); // review opens on the colour / B&W choice so it isn't skipped
    setShootFocus(0);
    setFrameBack(false);
  }, [step]);
  // Touching the screen with a mouse hides the clicker highlight.
  useEffect(() => {
    const off = () => setClicker(false);
    window.addEventListener("pointerdown", off);
    return () => window.removeEventListener("pointerdown", off);
  }, []);
  const ring = (on: boolean) => clicker && on && "outline-4 outline-offset-4 outline-dashed outline-gold";
  // Clicker hint pill (bottom-right): what ▲▼ do, what ▲ alone does, what ■ does
  const hint: { arrows?: string; up?: string; confirm?: string } | null =
    step === "history" ? { arrows: "browse", confirm: "back" }
    : step === "layout" ? { arrows: "move", confirm: layoutFocus >= LAYOUTS.length ? "back" : "select" }
    : step === "frame" ? { arrows: "change frame", confirm: frameBack ? "back" : cameraError ? "reconnect" : "start!" }
    : step === "shoot" ? (shootError ? { arrows: "move", confirm: "select" } : countdown !== null ? { up: "cancel" } : null)
    : step === "review" ? { arrows: "colour / b&w", confirm: "get my photo" }
    : step === "share" ? (uploadError && !uploading ? { confirm: "try again" } : null)
    : null;

  const isStrip = sheet.w < sheet.h / 2;

  const btn =
    "inline-flex items-center justify-center gap-2 rounded-full border-2 border-ink px-8 py-4 text-base font-bold shadow-[4px_4px_0_var(--ink)] transition-transform hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-50";
  const primary = cn(btn, "bg-beige text-maroon");
  const secondary = cn(btn, "bg-cream text-ink");

  const back = (to: Step, focused = false) => (
    <button onClick={() => goBack(to)} className={cn(secondary, "px-5 py-3 text-sm", ring(focused))}>
      <ArrowLeft className="h-4 w-4" /> Back
    </button>
  );

  const liveStage = (
    <div className="relative flex min-h-0 flex-1 items-center justify-center">
      {previewEnabled && (
        <img
          ref={liveRef}
          src={`/api/preview.mjpg?k=${previewKey}`}
          alt=""
          onLoad={() => setLiveOk(true)}
          onError={() => { setLiveOk(false); setCameraError((e) => e ?? "Couldn't start the live preview. Check the camera, then go back and try again."); }}
          className="pointer-events-none absolute h-px w-px opacity-0"
        />
      )}
      <div className="relative h-full max-h-full overflow-hidden rounded-xl border-[6px] border-cream bg-cream shadow-[0_0_0_4px_var(--ink),8px_8px_0_4px_var(--ink)]">
        <canvas
          ref={previewRef}
          className="block h-full max-h-full w-auto max-w-full"
          style={{ aspectRatio: `${sheet.w} / ${sheet.h}` }}
        />
        {cameraError && step === "frame" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-ink/80 p-6 text-center">
            <p className="max-w-sm text-sm text-cream">{reconnecting ? "Reconnecting the camera…" : cameraError}</p>
            {!reconnecting && (
              <>
                <button onClick={() => void reconnectCamera()} className={cn(primary, "px-6 py-3 text-sm", ring(true))}>
                  <RefreshCw className="h-4 w-4" /> reconnect camera
                </button>
                <p className="max-w-xs text-xs text-cream/70">Check the camera is on, the USB cable is in, and it&apos;s in USB Streaming mode. It reconnects by itself once it&apos;s back.</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );

  // Shooting: big live camera (like the original booth) + the strip filling in on the side.
  const shootSlot = sheet.slots[0]!; // all slots of a layout share one shape
  const shootStage = (
    <div className="flex min-h-0 w-full flex-1 items-stretch justify-center gap-6 tall:flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center tall:w-full tall:flex-none">
      {/* Same crop as the photo's slot in the frame, so what guests see is exactly what they get. */}
      <div
        className="relative max-h-full max-w-full overflow-hidden rounded-xl border-[6px] border-cream bg-ink shadow-[0_0_0_4px_var(--ink),8px_8px_0_4px_var(--ink)] wide:h-full tall:w-full"
        style={{ aspectRatio: `${shootSlot.w} / ${shootSlot.h}` }}
      >
        {previewEnabled && (
          <img
            ref={liveRef}
            src={`/api/preview.mjpg?k=${previewKey}`}
            alt=""
            onLoad={() => setLiveOk(true)}
            onError={() => setLiveOk(false)}
            className="pointer-events-none absolute h-px w-px opacity-0"
          />
        )}
        <canvas ref={shootCanvas} className="absolute inset-0 h-full w-full object-contain" />
        {!previewEnabled && !justTaken && (
          <div className="absolute inset-0 flex items-center justify-center text-3xl font-black text-cream">look at the camera!</div>
        )}
        {countdown !== null && (
          <div className="absolute inset-0 flex items-center justify-center bg-ink/20">
            <span key={countdown} className="animate-in zoom-in text-[18rem] font-black leading-none text-cream drop-shadow-[0_6px_24px_rgba(0,0,0,0.5)]">{countdown}</span>
          </div>
        )}
        {flash && <div className="absolute inset-0 bg-cream" />}
        {countdown !== null && !shootError && (
          <button onClick={() => { cancelShootRef.current = true; }} className={cn(secondary, "absolute right-4 top-4 px-4 py-2 text-sm")}>
            <ArrowLeft className="h-4 w-4" /> cancel
          </button>
        )}
        {shotsNeeded > 1 && (
          <div className="absolute left-4 top-4 rounded-full border-2 border-ink bg-maroon px-5 py-2 text-xl font-bold text-cream shadow-[3px_3px_0_var(--ink)]">
            Shot {Math.min(shotIndex + 1, shotsNeeded)} of {shotsNeeded}
          </div>
        )}
        {shootError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-ink/85 p-6 text-center">
            <p className="max-w-md text-lg text-cream">Couldn&apos;t take that photo. {shootError.message}</p>
            <div className="flex gap-3">
              <button onClick={() => { setShootError(null); resumeChoosing(); setStep("frame"); }} className={cn(secondary, "px-5 py-3 text-sm", ring(shootFocus === 1))}>
                <ArrowLeft className="h-4 w-4" /> Back
              </button>
              <button onClick={() => void runShoot(shootError.from)} className={cn(primary, "px-6 py-3 text-sm", ring(shootFocus === 0))}>
                <RefreshCw className="h-4 w-4" /> Try again
              </button>
            </div>
          </div>
        )}
      </div>
      </div>
      <div className={cn("hidden shrink-0 flex-col items-center justify-center gap-3 wide:flex tall:flex tall:min-h-0 tall:w-full tall:flex-1 tall:flex-row tall:gap-10", isStrip ? "wide:w-40" : "wide:w-56")}>
        <div className="flex flex-col items-center">
          <HopeSays side="top" className="-mb-5">
            {shootError ? "oops!" : justTaken ? "so cute!" : countdown !== null ? "smile!" : "get ready!"}
          </HopeSays>
          <Hope mood={shootError ? "sad" : justTaken ? "happy" : "excited"} size={tall ? 240 : 170} />
        </div>
        <div className="w-full overflow-hidden rounded-xl border-4 border-ink bg-cream shadow-[6px_6px_0_var(--ink)] tall:h-full tall:w-auto">
          <canvas ref={previewRef} className="block h-auto w-full tall:h-full tall:w-auto" style={{ aspectRatio: `${sheet.w} / ${sheet.h}` }} />
        </div>
      </div>
    </div>
  );

  return (
    <main className={cn("paper relative overflow-hidden font-arial lowercase text-ink [&_button]:lowercase", "h-[var(--app-h)]")}
      onClickCapture={(e) => { if ((e.target as HTMLElement).closest("button")) playTick(); }}>
      {step === "start" && <ScrapbookSides />}
      {step === "start" && <ScrapbookTopBottom />}
      {step !== "start" && <ScrapbookCorners />}
      <button
        onClick={toggleFull}
        aria-label={isFull ? "Exit full screen" : "Full screen"}
        className="fixed right-4 top-4 z-20 rounded-full border-2 border-ink bg-cream p-3 shadow-[3px_3px_0_var(--ink)]"
      >
        {isFull ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
      </button>
      <button
        onClick={nextOrientation}
        aria-label={`Screen: ${ORIENTATION_LABEL[orientation]}. Click to rotate`}
        title={`Screen: ${ORIENTATION_LABEL[orientation]} (click or press O to rotate)`}
        className="fixed right-20 top-4 z-20 flex items-center gap-2 rounded-full border-2 border-ink bg-cream p-3 text-xs font-bold text-ink shadow-[3px_3px_0_var(--ink)]"
      >
        <RotateCw className="h-5 w-5" />
        {step === "start" && <span className="pr-1">{orientation === "landscape" ? "landscape" : "portrait"}</span>}
      </button>

      <div className={cn("mx-auto flex flex-col items-center px-4", step === "shoot" ? "max-w-[1600px] px-8" : step === "share" ? "max-w-[1500px] px-8" : "max-w-5xl", step === "frame" || step === "shoot" ? "h-[var(--app-h)] pb-[calc(var(--app-h)*0.05)] pt-[calc(var(--app-h)*0.05+2.75rem)]" : step === "history" ? "h-[var(--app-h)] py-[calc(var(--app-h)*0.05)]" : "h-[var(--app-h)] py-[calc(var(--app-h)*0.06)]")}>
        <header className={cn("relative z-10 text-center", step === "start" ? "mt-[calc(var(--app-h)*0.16)] mb-10" : step === "frame" || step === "shoot" || step === "history" ? "mb-1" : "mb-6")}>
          {step === "start" && (
            <p className="mb-2 text-xs font-bold tracking-[0.4em] text-beige/80">army of god sydney · photobooth</p>
          )}
          <h1 className={cn("font-script normal-case leading-none text-beige", step === "start" ? "text-7xl @min-[40rem]:text-8xl" : step === "frame" || step === "shoot" || step === "history" ? "text-4xl" : "text-5xl")}>
            {step === "start" ? (<>AOG Sydney<br />Christmas 2026</>) : "AOG Sydney Christmas 2026"}
          </h1>
          {step === "start" && (
            <p className="mt-4 text-sm italic text-beige/80">the story of hope · 5–6 december 2026</p>
          )}
        </header>

        {step === "start" && (
          <>
            <div className="relative z-10">
              <button onClick={begin} className={cn(primary, "animate-pulse px-14 py-6 text-2xl outline-2 outline-offset-4 outline-dashed outline-gold")}>
                <Camera className="h-7 w-7" /> Tap to start
              </button>
            </div>
            <div className="relative z-10 mt-8 flex items-center gap-2">
              <StartHope />
              <ClickerLegend big callout confirm="press to start" />
            </div>
          </>
        )}

        {step === "layout" && (
          <div className="relative z-10 flex w-full flex-1 flex-col items-center">
            <div className="mb-4 flex items-center gap-6">
              <h2 className="text-2xl font-black text-beige">choose your layout</h2>
              <StepTimer key="layout" seconds={chooseSeconds} deadline={chooseEnd} onDone={chooseTimeUp} label="to choose layout & frame" />
            </div>
            <div className="flex w-full max-w-xl flex-1 flex-col justify-center gap-[calc(var(--app-h)*0.025)]">
              {LAYOUTS.map((L, idx) => (
                <button
                  key={L.id}
                  onClick={() => {
                    setLayout(L);
                    setStep("frame");
                  }}
                  className={cn(
                    "flex items-center gap-6 rounded-2xl border-4 border-ink bg-cream px-6 py-3 text-left shadow-[6px_6px_0_var(--ink)] transition-transform hover:-translate-y-1",
                    clicker && layoutFocus === idx && "-translate-y-1 bg-beige outline-4 outline-offset-4 outline-dashed outline-gold",
                  )}
                >
                  {/* sized from the screen height so all three always fit */}
                  <div className="relative shrink-0 bg-ink" style={{ height: `calc(var(--app-h) * ${tall ? 0.12 : 0.15})`, aspectRatio: `${L.w} / ${L.h}` }}>
                    {L.slots.map((r, i) => (
                      <div key={i} className="absolute bg-cream" style={{ left: `${(r.x / L.w) * 100}%`, top: `${(r.y / L.h) * 100}%`, width: `${(r.w / L.w) * 100}%`, height: `${(r.h / L.h) * 100}%` }} />
                    ))}
                  </div>
                  <div className="flex flex-col">
                    <span className="text-2xl font-black normal-case">{L.name}</span>
                    <span className="text-sm font-medium text-ink-soft">
                      {L.size === "2x6" ? "photo strip" : "4x6 photo"} · {L.poses} poses
                    </span>
                    {L.groups && (
                      <span className="mt-2 inline-flex w-max items-center gap-1.5 rounded-full border-2 border-ink bg-gold px-3 py-0.5 text-sm font-black text-ink">
                        <Users className="h-4 w-4" /> recommended for large groups
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
            <div className="mt-6">{back("start", layoutFocus >= LAYOUTS.length)}</div>
            <div className="pointer-events-none fixed bottom-20 right-12 z-30 hidden flex-col items-center wide:flex tall:flex">
              <HopeSays side="top" className="relative z-10 -mb-10 whitespace-nowrap">pick a layout!</HopeSays>
              <Hope mood="curious" size={tall ? 260 : 240} />
            </div>
          </div>
        )}

        {step === "frame" && (
          <>
            <div className="relative z-10 mb-2 flex w-full items-center justify-center gap-6">
              <h2 className="text-2xl font-black text-beige">choose your frame</h2>
              <StepTimer key="frame" seconds={chooseSeconds} deadline={chooseEnd} onDone={chooseTimeUp} paused={choosePaused} label="to choose your frame" />
              <button
                onClick={toggleMirror}
                title="Flip the picture left/right (press M)"
                className="flex items-center gap-1.5 rounded-full border-2 border-ink bg-cream/90 px-3 py-1 text-xs font-bold text-ink shadow-[2px_2px_0_var(--ink)]"
              >
                <FlipHorizontal2 className="h-4 w-4" /> mirror: {mirror ? "on" : "off"}
              </button>
              {/* camera (for the operator) */}
              {cameraList?.switchable && cameraList.cameras.length > 0 ? (
                <label className="flex items-center gap-1.5 rounded-full border-2 border-ink bg-cream/90 px-3 py-1 text-xs font-bold text-ink shadow-[2px_2px_0_var(--ink)]">
                  <Camera className="h-4 w-4" />
                  <select
                    value={cameraList.current ?? ""}
                    disabled={switching}
                    onChange={(e) => void switchCamera(e.target.value)}
                    className="max-w-44 bg-transparent disabled:opacity-60"
                  >
                    {!cameraList.current && <option value="">choose…</option>}
                    {cameraList.current && !cameraList.cameras.includes(cameraList.current) && (
                      <option value={cameraList.current}>{camName(cameraList.current)} (not connected)</option>
                    )}
                    {cameraList.cameras.map((n) => (
                      <option key={n} value={n}>{camName(n)}</option>
                    ))}
                  </select>
                  {switching && <span className="font-medium">switching…</span>}
                </label>
              ) : (
                cameraLabel && !cameraError && (
                  <span className="flex items-center gap-1.5 rounded-full border-2 border-ink bg-cream/90 px-3 py-1 text-xs font-bold text-ink">
                    <Camera className="h-4 w-4" />{cameraLabel}
                  </span>
                )
              )}
            </div>
            <div className="relative z-10 flex min-h-0 w-full flex-1 flex-col items-center gap-4 wide:flex-row wide:items-stretch wide:justify-center wide:gap-10">
              {/* preview as big as the screen allows; Hope sits at its bottom-left corner */}
              <div className="relative flex min-h-0 w-full flex-1 justify-center wide:w-auto wide:flex-none">
                {liveStage}
                <div className="pointer-events-none absolute bottom-0 right-full -mr-14 hidden flex-col items-center wide:flex">
                  <HopeSays side="top" className="relative z-10 -mb-14 whitespace-nowrap">{hopeLine("frame", false, false, !!cameraError)}</HopeSays>
                  <Hope mood={hopeFor("frame", false, false, !!cameraError)} size={360} className="-mb-10" />
                </div>
              </div>
              <div className="flex min-h-0 flex-col items-center gap-3 wide:justify-center">
                <div className="flex max-h-full min-h-0 w-72 flex-col gap-2 overflow-y-auto rounded-2xl border-4 border-ink bg-cream p-3 shadow-[6px_6px_0_var(--ink)] tall:max-h-[calc(var(--app-h)*0.25)]">
                  {frameList.map((f) => (
                    <button
                      key={f.id}
                      ref={(el) => { frameButtons.current[f.id] = el; }}
                      onClick={() => setFrame(f)}
                      className={cn(
                        "flex shrink-0 items-center gap-4 rounded-xl border-2 p-2 text-left transition-all",
                        frame.id === f.id ? cn("border-ink bg-beige text-maroon", !(clicker && frameBack) && "outline-4 outline-offset-2 outline-dashed outline-gold") : "border-transparent text-ink hover:bg-beige/50",
                      )}
                    >
                      <FrameThumb frame={f} layout={layout} />
                      <span className="text-lg font-black leading-tight">{f.name}</span>
                    </button>
                  ))}
                </div>
                <div className="flex w-72 flex-col gap-2">
                  <button onClick={() => void runShoot()} disabled={!!cameraError} className={cn(primary, "w-full py-3 text-lg", ring(!cameraError && !frameBack))}>
                    <Camera className="h-6 w-6" /> Start!
                  </button>
                  {back("layout", frameBack)}
                </div>
              </div>
            </div>
          </>
        )}

        {step === "shoot" && (
          <>
            <h2 className="mb-2 text-xl font-black text-beige">get ready!</h2>
            {shootStage}
          </>
        )}

        {step === "history" && (
          <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-4">
            <div className="flex items-center gap-6">
              <h2 className="text-2xl font-black text-beige">past photos</h2>
              <StepTimer key={`h${historyFocus}`} seconds={60} onDone={() => setStep("start")} label="back to start" />
            </div>
            {historyItems === null ? (
              <p className="font-bold text-beige">loading…</p>
            ) : historyItems.length === 0 ? (
              <p className="font-bold text-beige">no photos yet</p>
            ) : (
              <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-6 wide:flex-row wide:items-stretch wide:justify-center">
                <div className="flex min-h-0 w-full flex-col gap-2 overflow-y-auto p-2 wide:w-72 tall:max-h-[calc(var(--app-h)*0.35)]">
                  {historyItems.map((h, i) => (
                    <button
                      key={h.id}
                      ref={(el) => { if (i === historyFocus) el?.scrollIntoView({ block: "nearest" }); }}
                      onClick={() => setHistoryFocus(i)}
                      className={cn(
                        "flex shrink-0 items-center gap-3 rounded-xl border-4 p-1.5 text-left",
                        i === historyFocus ? "border-gold bg-beige text-maroon outline-4 outline-offset-2 outline-dashed outline-gold" : "border-transparent text-beige hover:border-beige/40",
                      )}
                    >
                      <img src={h.image} alt="" loading="lazy" className="h-20 w-auto rounded border-2 border-ink bg-cream" />
                      <span className="text-sm font-bold">{new Date(h.created * 1000).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}</span>
                    </button>
                  ))}
                </div>
                {(() => {
                  const h = historyItems[Math.min(historyFocus, historyItems.length - 1)]!;
                  const link = h.drive_url ?? h.lan_url;
                  return (
                    <div className="flex min-h-0 flex-col items-center gap-4 wide:flex-row wide:items-center">
                      <img src={h.image} alt="Selected photo" className="max-h-[calc(var(--app-h)*0.6)] w-auto rounded-2xl border-4 border-ink bg-cream shadow-[8px_8px_0_var(--ink)] tall:max-h-[calc(var(--app-h)*0.3)]" />
                      <div className="flex flex-col items-center gap-2">
                        <div className="rounded-2xl border-4 border-ink bg-cream p-4 shadow-[6px_6px_0_var(--ink)]">
                          <QRCodeSVG value={link} size={260} level="M" />
                        </div>
                        <p className="max-w-72 text-center text-xs font-bold text-beige/80">
                          {h.drive_url ? "scan to open on your phone" : "not online yet: works only on the same wi-fi as the booth"}
                        </p>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
            {back("start")}
          </div>
        )}

        {(step === "review" || step === "share") && result && (
          <div className={cn("flex w-full flex-col items-center gap-6 wide:flex-row wide:justify-center", step === "share" ? "wide:flex-1 wide:items-center wide:gap-28" : "wide:items-start")}>
            <img
              src={result}
              alt="Your photo"
              className={cn(
                "rounded-2xl border-4 border-ink bg-cream shadow-[8px_8px_0_var(--ink)]",
                isStrip ? step === "share" ? "max-h-[calc(var(--app-h)*0.75)] tall:max-h-[calc(var(--app-h)*0.4)] w-auto" : "max-h-[calc(var(--app-h)*0.7)] tall:max-h-[calc(var(--app-h)*0.5)] w-auto" : "max-h-[calc(var(--app-h)*0.75)] tall:max-h-[calc(var(--app-h)*0.42)] w-auto min-w-0",
              )}
            />
            <div className={cn("flex w-full shrink-0 flex-col items-center gap-4", step === "share" ? "max-w-md wide:w-[26rem]" : "max-w-xs wide:w-72")}>
              {step === "review" ? (
                <>
                  <h2 className="text-2xl font-black text-beige">looking good!</h2>
                  <p className="-mt-3 text-base font-bold text-beige/90">pick your style</p>
                  {/* the buttons ARE the choice: highlight / hover previews it on the big picture, press / click picks it */}
                  <div className="flex w-full flex-col gap-3">
                    {(["color", "bw"] as Filter[]).map((f, i) => {
                      const on = reviewFocus === 3 + i;
                      return (
                        <button
                          key={f}
                          onClick={() => void doShare(f)}
                          onMouseEnter={() => { setReviewFocus(3 + i); setFilter(f); }}
                          aria-pressed={on}
                          className={cn(
                            "flex items-center gap-4 rounded-2xl border-4 p-2 pr-4 text-left transition-transform hover:-translate-y-0.5",
                            on ? "border-gold bg-cream shadow-[4px_4px_0_var(--ink)]" : "border-ink bg-cream/70 opacity-80",
                            ring(on),
                          )}
                        >
                          {variants && <img src={variants[f]} alt="" className="h-24 w-auto rounded-md border-2 border-ink object-contain" />}
                          <span className="flex flex-col">
                            <span className="text-xl font-black normal-case text-ink">{f === "color" ? "colour" : "black & white"}</span>
                            <span className={cn("text-xs font-bold text-maroon", !on && "invisible")}>press to get my photo</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <HopeWithBubble mood="happy" size={270} text="colour or black & white?" className="-ml-20 mt-4 hidden wide:block tall:block" />
                </>
              ) : (
                <>
                  <h2 className="text-center text-4xl font-black text-beige">scan to get your photo</h2>
                  {/* no "done" button: this timer takes guests back to the start screen */}
                  {!uploading && <StepTimer key={shareLink ?? lanLink ?? "failed"} seconds={qrSeconds} onDone={finish} label="seconds to scan" />}
                  <div className="flex h-[22rem] w-[22rem] items-center justify-center rounded-3xl border-4 border-ink bg-cream p-5 shadow-[8px_8px_0_var(--ink)] tall:h-80 tall:w-80">
                    {shareLink || lanLink ? (
                      <QRCodeSVG value={(shareLink ?? lanLink)!} size={300} level="M" className="h-full w-full" />
                    ) : uploading ? (
                      <span className="h-14 w-14 animate-spin rounded-full border-[6px] border-ink/20 border-t-maroon" aria-label="generating qr code" />
                    ) : (
                      <p className="text-center text-sm font-bold text-maroon">Couldn&apos;t save the photo online.</p>
                    )}
                  </div>
                  {!shareLink && lanLink && !uploading && (
                    <p className="-mt-1 max-w-80 text-center text-sm font-bold text-beige/90">not online right now: this qr only works on the same wi-fi as the booth</p>
                  )}
                  {uploadError && !uploading && (
                    <button onClick={() => void doShare()} className={cn(secondary, "w-full", ring(true))}>
                      <RefreshCw className="h-4 w-4" /> Try again
                    </button>
                  )}
                  <HopeWithBubble
                    mood={hopeFor("share", uploading, uploadError, false)}
                    size={220}
                    text={hopeLine("share", uploading, uploadError, false)}
                    className={cn("-ml-28 mt-2 hidden wide:block tall:block", uploading && "invisible")} // shown on the "get your phone ready" card instead
                  />
                </>
              )}
            </div>
          </div>
        )}


        {/* operator only (laptop mouse / S key): skip the QR timer. tabIndex -1 + not in the clicker's options,
            so the clicker can never land on it. Hidden while the upload runs. */}
        {step === "share" && !uploading && (
          <button
            tabIndex={-1}
            onClick={finish}
            className="fixed bottom-4 left-6 z-30 flex items-center gap-2 rounded-full border-2 border-ink bg-cream/90 px-4 py-2 text-sm font-bold text-ink shadow-[3px_3px_0_var(--ink)] hover:bg-cream"
          >
            <SkipForward className="h-4 w-4" /> skip
          </button>
        )}

        {/* the camera sits above the middle of the screen */}
        {(step === "frame" || step === "shoot") && (
          <div className="look-here pointer-events-none fixed left-1/2 top-0 z-30 flex -translate-x-1/2 items-center gap-4 rounded-b-3xl border-x-4 border-b-4 border-ink bg-cream px-10 pb-3 pt-2 text-4xl font-black text-maroon">
            <span className="animate-bounce text-3xl">▲</span>
            <Camera className="h-9 w-9" /> look here!
            <span className="animate-bounce text-3xl">▲</span>
          </div>
        )}

        {/* while the QR is being made: one big instruction, everything else out of focus */}
        {step === "share" && uploading && (
          <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-ink/45 p-6 backdrop-blur-md">
            <div className="animate-in zoom-in flex max-w-2xl flex-col items-center gap-5 rounded-3xl border-4 border-ink bg-cream px-12 py-10 text-center shadow-[10px_10px_0_var(--ink)]">
              <span className="text-7xl" aria-hidden>📱</span>
              <h2 className="text-5xl font-black leading-tight text-maroon">get your phone ready!</h2>
              <p className="text-2xl font-bold text-ink">open your camera app to scan the qr code</p>
              <div className="mt-2 flex items-center gap-3 text-lg font-bold text-ink-soft">
                <span className="h-7 w-7 animate-spin rounded-full border-4 border-ink/20 border-t-maroon" />
                generating your qr code…
              </div>
            </div>
            {/* same Hope as the QR screen while saving: lying down resting, with her bubble */}
            <HopeWithBubble mood={hopeFor("share", true, false, false)} size={tall ? 320 : 280} text={hopeLine("share", true, false, false)} className="mt-4" />
          </div>
        )}

        {hint && step !== "start" && (
          <div className="pointer-events-none fixed bottom-4 right-6 z-20 flex items-center gap-3 rounded-full border-2 border-ink bg-cream/95 px-5 py-2 text-sm font-bold text-ink shadow-[3px_3px_0_var(--ink)]">
            <span className="text-ink-soft">clicker</span>
            {hint.arrows && <span className="flex items-center gap-1"><Kbd>▲</Kbd><Kbd>▼</Kbd> {hint.arrows}</span>}
            {hint.up && <span className="flex items-center gap-1"><Kbd>▲</Kbd> {hint.up}</span>}
            {hint.confirm && <span className="flex items-center gap-1"><Kbd><span className="block h-2.5 w-4 rounded-[2px] border-2 border-ink" aria-label="rectangle button" /></Kbd> {hint.confirm}</span>}
          </div>
        )}

        <footer className={cn("mt-auto pt-10 text-center text-xs text-beige/60", step !== "start" && "hidden")}>
          Photos are saved to Google Drive so you can scan and download them.
        </footer>
      </div>
    </main>
  );
}

const camName = (n: string) => (n === "ILCE-7CM2" ? "Sony A7C II" : n);

function Kbd({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md border-2 border-ink bg-beige px-1 text-xs">{children}</span>;
}

/** Hope's mood + line for each step (the shoot step has its own, next to the strip). */
function hopeFor(step: Step, uploading: boolean, uploadError: boolean, cameraError: boolean): HopeMood {
  if (step === "layout") return "curious";
  if (step === "frame") return cameraError ? "sad" : "neutral";
  if (step === "review") return "happy";
  if (step === "share") return uploadError ? "sad" : uploading ? "resting" : "excited";
  return "happy";
}
function hopeLine(step: Step, uploading: boolean, uploadError: boolean, cameraError: boolean): string {
  if (step === "layout") return "pick a layout!";
  if (step === "frame") return cameraError ? "i can't see the camera…" : "which frame do you like?";
  if (step === "review") return "you look amazing!";
  if (step === "share") return uploadError ? "oops, let's try again?" : uploading ? "saving it for you…" : "merry christmas!";
  return "";
}
function ScrapbookSides() {
  const item = "pointer-events-none absolute select-none drop-shadow-[4px_8px_10px_rgba(20,0,0,0.45)]";
  const L: [string, string][] = [
    [cutLace, "-left-16 -top-10 w-72 -rotate-12"],
    [cutPolaroid, "left-24 top-6 w-56 rotate-6"],
    [cutKey, "-left-6 top-[30%] w-52 rotate-[25deg]"],
    [cutLetter, "left-28 top-[38%] w-60 -rotate-6"],
    [cutDenim, "-left-12 top-[62%] w-64 rotate-3"],
    [cutFlower, "left-32 bottom-[-4rem] w-56 rotate-12"],
    [cutStamp, "-left-8 bottom-[-3rem] w-48 -rotate-12"],
  ];
  const R: [string, string][] = [
    [cutDenim, "-right-14 -top-12 w-72 rotate-12"],
    [cutFlower, "right-28 top-0 w-52 -rotate-6"],
    [cutLetter, "-right-10 top-[26%] w-64 rotate-6"],
    [cutKey, "right-36 top-[34%] w-44 -rotate-[30deg]"],
    [cutPolaroid, "right-20 top-[55%] w-56 -rotate-3"],
    [cutLace, "-right-16 bottom-[-3rem] w-72 rotate-12"],
    [cutStamp, "right-44 bottom-[-2rem] w-44 rotate-6"],
  ];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 hidden wide:block">
      <div className="absolute inset-y-0 left-0 w-[calc(var(--app-w)*0.3)] max-w-md origin-left scale-75 @min-[64rem]:scale-100">
        {L.map(([src, c], i) => <img key={i} src={src} alt="" className={cn(item, c)} />)}
      </div>
      <div className="absolute inset-y-0 right-0 w-[calc(var(--app-w)*0.3)] max-w-md origin-right scale-75 @min-[64rem]:scale-100">
        {R.map(([src, c], i) => <img key={i} src={src} alt="" className={cn(item, c)} />)}
      </div>
    </div>
  );
}

/** Smaller cut-outs tucked into the corners of every other screen, so it isn't plain red. */
function ScrapbookCorners({ skipBottomRight }: { skipBottomRight?: boolean }) {
  const item = "pointer-events-none absolute select-none drop-shadow-[4px_8px_10px_rgba(20,0,0,0.45)]";
  const C: [string, string][] = [
    [cutLace, "-left-24 -top-20 w-64 -rotate-12"],
    [cutFlower, "left-14 -top-16 w-40 rotate-12"],
    [cutDenim, "-right-24 -top-20 w-64 rotate-12"],
    [cutStamp, "right-36 -top-14 w-32 -rotate-6"],
    [cutLetter, "-left-20 -bottom-20 w-56 -rotate-6"],
    [cutKey, "left-28 -bottom-10 w-36 rotate-[25deg]"],
    [cutLace, "-right-24 -bottom-20 w-64 rotate-12"],
    [cutPolaroid, "right-24 -bottom-24 w-40 -rotate-6"],
  ];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 origin-center opacity-90">
      {(skipBottomRight ? C.slice(0, 6) : C).map(([src, c], i) => <img key={i} src={src} alt="" className={cn(item, c)} />)}
    </div>
  );
}

/** Start-screen cut-outs for a tall (portrait) screen: a band along the top and the bottom. */
function ScrapbookTopBottom() {
  const item = "pointer-events-none absolute select-none drop-shadow-[4px_8px_10px_rgba(20,0,0,0.45)]";
  const T: [string, string][] = [
    [cutLace, "-left-16 -top-16 w-80 -rotate-12"],
    [cutPolaroid, "left-[22%] -top-10 w-56 rotate-6"],
    [cutFlower, "right-[24%] -top-12 w-52 -rotate-6"],
    [cutDenim, "-right-16 -top-14 w-80 rotate-12"],
  ];
  const B: [string, string][] = [
    [cutKey, "-left-6 bottom-[14%] w-52 rotate-[25deg]"],
    [cutLetter, "-left-10 -bottom-12 w-72 -rotate-6"],
    [cutStamp, "left-[34%] -bottom-14 w-48 rotate-6"],
    [cutPolaroid, "-right-8 bottom-[12%] w-56 -rotate-3"],
    [cutLace, "-right-16 -bottom-16 w-80 rotate-12"],
  ];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 hidden tall:block">
      {[...T, ...B].map(([src, c], i) => <img key={i} src={src} alt="" className={cn(item, c)} />)}
    </div>
  );
}

function FrameThumb({ frame, layout }: { frame: FrameStyle; layout: Layout }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const S = sheetFor(layout, frame);
    c.width = S.w;
    c.height = S.h;
    renderSheet(c.getContext("2d")!, S, frame, () => null, false);
  }, [frame, layout]);
  const S = sheetFor(layout, frame);
  return <canvas ref={ref} className="h-32 w-auto rounded tall:h-28" style={{ aspectRatio: `${S.w} / ${S.h}` }} />;
}

/** Start screen: happy Hope left of the clicker drawing, her bubble (up-left of her) switching between a hello and a nudge. */
const START_LINES = ["hi, i'm hope!", "come on, press the rectangle button on your clicker!"];
function StartHope() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % START_LINES.length), 3500);
    return () => clearInterval(t);
  }, []);
  const size = 300;
  return (
    <div className="pointer-events-none relative ml-24 self-start" style={{ width: size, height: size }}>
      <Hope mood="happy" size={size} />
      {/* anchored at the bubble's bottom-right (the tail), so longer text grows up/left, away from Hope */}
      <div className="hope-bubble-left absolute z-10" style={{ right: size * 0.56, bottom: size * 0.48 }}>
        <HopeSays key={i} side="bottomRight" className="w-60 max-w-none text-lg">{START_LINES[i]}</HopeSays>
      </div>
    </div>
  );
}
