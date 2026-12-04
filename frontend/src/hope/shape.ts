/**
 * "Hope" — the AOG Sydney Christmas 2026 character. Official artwork from comms
 * (src/assets/hope/*.png, cleaned + aligned by scripts/prepare_hope.py: 600x600, feet on y=500).
 * This module owns the art, preloading, and drawing Hope onto a canvas (photo frames).
 */
import neutral from "../assets/hope/neutral.png";
import side from "../assets/hope/side.png";
import back from "../assets/hope/back.png";
import happy from "../assets/hope/happy.png";
import excited from "../assets/hope/excited.png";
import curious from "../assets/hope/curious.png";
import resting from "../assets/hope/resting.png";
import sad from "../assets/hope/sad.png";

export type HopeMood = "neutral" | "happy" | "excited" | "curious" | "resting" | "sad" | "side" | "back";

export const HOPE_ART: Record<HopeMood, string> = { neutral, side, back, happy, excited, curious, resting, sad };

type Loaded = { img: HTMLImageElement; box: { x: number; y: number; w: number; h: number } };
const loaded: Partial<Record<HopeMood, Loaded>> = {};

/** Tight bounding box of the visible pixels, so frames can size Hope by her body, not the canvas. */
function measure(img: HTMLImageElement) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 >= x0 ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : { x: 0, y: 0, w: width, h: height };
}

let started = false;
/** Load all poses once (call at app start) so pose switches and frame rendering are instant. */
export function preloadHopeArt() {
  if (started) return;
  started = true;
  (Object.keys(HOPE_ART) as HopeMood[]).forEach((m) => {
    const img = new Image();
    img.onload = () => {
      loaded[m] = { img, box: measure(img) };
    };
    img.src = HOPE_ART[m];
  });
}

/** Draw Hope on a 2D canvas, sized by her body: (cx, cy) = centre, h = body height in px. */
export function drawHope(ctx: CanvasRenderingContext2D, cx: number, cy: number, h: number, mood: HopeMood = "neutral") {
  const art = loaded[mood] ?? loaded.neutral;
  if (!art) return; // not loaded yet; the live preview redraws every frame anyway
  const { img, box } = art;
  const w = (box.w / box.h) * h;
  ctx.save();
  ctx.shadowColor = "rgba(255,225,90,0.6)";
  ctx.shadowBlur = h * 0.12;
  ctx.drawImage(img, box.x, box.y, box.w, box.h, cx - w / 2, cy - h / 2, w, h);
  ctx.restore();
}
