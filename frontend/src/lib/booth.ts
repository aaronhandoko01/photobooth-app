/** Layouts (A–E) and frame styles, plus one renderer used for live preview and final PNG. */
import { drawHope, type HopeMood } from "../hope/shape";

/** Event branding printed on the frames. */
export const BRAND = { title: "AOG Sydney", sub: "Christmas 2026", theme: "the story of hope" };

export type Rect = { x: number; y: number; w: number; h: number };
export type Layout = {
  id: string;
  name: string;
  size: string;
  poses: number;
  w: number;
  h: number;
  slots: Rect[];
  caption: Rect;
  groups?: boolean; // wide photo holes → shown as "recommended for large groups"
};

const P = 40; // outer padding
const G = 30; // gap

function stack(w: number, n: number, slotH: number, slotW = w - P * 2, cols = 1): { slots: Rect[]; bottom: number } {
  const slots: Rect[] = [];
  const rows = Math.ceil(n / cols);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    slots.push({ x: P + c * (slotW + G), y: P + r * (slotH + G), w: slotW, h: slotH });
  }
  return { slots, bottom: P + rows * slotH + (rows - 1) * G };
}

function make(id: string, size: string, w: number, h: number, n: number, slotH: number, cols = 1): Layout {
  const slotW = (w - P * 2 - (cols - 1) * G) / cols;
  const { slots, bottom } = stack(w, n, slotH, slotW, cols);
  return { id, name: `Layout ${id}`, size, poses: n, w, h, slots, caption: { x: 0, y: bottom, w, h: h - bottom } };
}

export const LAYOUTS: Layout[] = [
  { ...make("A", "2x6", 600, 1800, 3, 390), groups: true },
  { ...make("B", "2x6", 600, 1800, 4, 350), groups: true },
  make("C", "4x6", 1200, 1800, 4, 660, 2),
  // D (1 pose) and E (2 poses) removed 2026-12-02 — only A, B, C at the event.
];

type Ctx = CanvasRenderingContext2D;
export type FrameStyle = {
  id: string;
  name: string;
  bg: (ctx: Ctx, L: Layout) => void;
  slot: (ctx: Ctx, r: Rect) => void;
  decorate?: (ctx: Ctx, L: Layout) => void;
  caption: (ctx: Ctx, L: Layout, k: number, date: string) => void;
  /** PNG frame designs (frames/ folder): own size + photo holes, only for one layout. */
  layoutId?: string;
  size?: { w: number; h: number };
  slots?: Rect[];
};

/** The sheet actually drawn: a PNG frame brings its own size and hole positions. */
export function sheetFor(L: Layout, F: FrameStyle): Layout {
  if (!F.size || !F.slots) return L;
  return { ...L, w: F.size.w, h: F.size.h, slots: F.slots, caption: { x: 0, y: F.size.h, w: F.size.w, h: 0 } };
}

export type CustomFrameInfo = { file: string; name: string; w: number; h: number; layout: string | null; slots: Rect[]; problem: string | null };

/** Frame from a designer PNG: photos go in the transparent holes, the PNG is drawn on top. */
export function pngFrame(info: CustomFrameInfo, img: HTMLImageElement): FrameStyle {
  return {
    id: `png:${info.file}`,
    name: info.name,
    layoutId: info.layout ?? undefined,
    size: { w: info.w, h: info.h },
    slots: info.slots,
    bg: (ctx, L) => {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, L.w, L.h);
    },
    slot: () => {},
    decorate: (ctx, L) => ctx.drawImage(img, 0, 0, L.w, L.h),
    caption: () => {},
  };
}

/* ---------- drawing helpers ---------- */
function gingham(ctx: Ctx, W: number, H: number, base: string, stripe: string, size: number) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = stripe;
  ctx.globalAlpha = 0.5;
  for (let x = 0; x < W; x += size * 2) ctx.fillRect(x, 0, size, H);
  for (let y = 0; y < H; y += size * 2) ctx.fillRect(0, y, W, size);
  ctx.globalAlpha = 1;
}
function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
function centerText(ctx: Ctx, text: string, x: number, y: number, font: string, color: string) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}
function bow(ctx: Ctx, cx: number, cy: number, s: number, color = "#111") {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  for (const d of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(d * s * 1.2, -s * 0.9, d * s * 1.3, s * 0.7, 0, 0);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(d * s * 0.1, s * 0.1);
    ctx.quadraticCurveTo(d * s * 0.4, s * 0.8, d * s * 0.7, s * 1.3);
    ctx.lineTo(d * s * 0.45, s * 1.3);
    ctx.quadraticCurveTo(d * s * 0.25, s * 0.8, 0, s * 0.15);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(0, 0, s * 0.22, s * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
function heart(ctx: Ctx, cx: number, cy: number, s: number, color: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.35);
  ctx.bezierCurveTo(-s, -s * 0.3, -s * 0.45, -s, 0, -s * 0.45);
  ctx.bezierCurveTo(s * 0.45, -s, s, -s * 0.3, 0, s * 0.35);
  ctx.fill();
  ctx.restore();
}
const plainBorder = (color: string, width: number) => (ctx: Ctx, r: Rect) => {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.strokeRect(r.x - width / 2, r.y - width / 2, r.w + width, r.h + width);
};
function capMid(L: Layout) {
  return { cx: L.w / 2, cy: L.caption.y + L.caption.h / 2 };
}

/* ---------- frames ---------- */
const ginghamFrame = (id: string, name: string, base: string, stripe: string, text: string): FrameStyle => ({
  id,
  name,
  bg: (ctx, L) => gingham(ctx, L.w, L.h, base, stripe, 22),
  slot: plainBorder("#ffffff", 14),
  caption: (ctx, L, k, date) => {
    const { cx, cy } = capMid(L);
    const w = Math.min(L.w - 80, 420 * k);
    const h = 120 * k;
    ctx.fillStyle = "#ffffff";
    rr(ctx, cx - w / 2, cy - h / 2, w, h, 20 * k);
    ctx.fill();
    centerText(ctx, BRAND.title, cx, cy - 14 * k, `italic 700 ${44 * k}px Georgia, serif`, text);
    centerText(ctx, `${BRAND.sub} · ${date}`, cx, cy + 32 * k, `500 ${20 * k}px Arial, sans-serif`, text);
  },
});

/** "The Story of Hope" frames in the concept palette: sage satin, ivory, Christmas red. */
function smallStar(ctx: Ctx, x: number, y: number, r: number, color: string) {
  const w = r * 0.22;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + w, y - w, x + r, y);
  ctx.quadraticCurveTo(x + w, y + w, x, y + r);
  ctx.quadraticCurveTo(x - w, y + w, x - r, y);
  ctx.quadraticCurveTo(x - w, y - w, x, y - r);
  ctx.fill();
}
const hopeFrame = (
  id: string, name: string, top: string, bottom: string, ink: string, script: string, slotColor: string, mood: HopeMood,
): FrameStyle => ({
  id,
  name,
  bg: (ctx, L) => {
    const g = ctx.createLinearGradient(0, 0, L.w * 0.3, L.h);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, L.w, L.h);
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(13, 13, L.w - 26, L.h - 26);
    ctx.lineWidth = 1;
    ctx.strokeRect(20, 20, L.w - 40, L.h - 40);
    ctx.restore();
  },
  slot: plainBorder(slotColor, 10),
  decorate: (ctx, L) => {
    const s = Math.min(L.w, 900) / 600;
    bow(ctx, L.w / 2, 24 * s, 24 * s, "#b3282d");
    smallStar(ctx, 34 * s, 34 * s, 9 * s, "#e8c35a");
    smallStar(ctx, L.w - 34 * s, 34 * s, 11 * s, "#e8c35a");
  },
  caption: (ctx, L, k, date) => {
    const { cx, cy } = capMid(L);
    const hh = Math.min(L.caption.h * 0.78, 230 * k);
    drawHope(ctx, cx - 150 * k, cy + 4 * k, hh, mood);
    const tx = cx + 70 * k;
    centerText(ctx, BRAND.title, tx, cy - 34 * k, `400 ${54 * k}px 'Pinyon Script', 'Brush Script MT', cursive`, script);
    ctx.save();
    ctx.letterSpacing = `${5 * k}px`;
    centerText(ctx, BRAND.sub.toUpperCase(), tx, cy + 22 * k, `600 ${22 * k}px Georgia, serif`, ink);
    ctx.letterSpacing = `${1.5 * k}px`;
    centerText(ctx, `${BRAND.theme} · ${date}`, tx, cy + 54 * k, `italic 400 ${15 * k}px Georgia, serif`, ink);
    ctx.restore();
  },
});

export const FRAMES: FrameStyle[] = [
  hopeFrame("hope-sage", "Story of Hope", "#a3ad87", "#7b8660", "#f6f0e1", "#fffaf0", "#f6f0e1", "neutral"),
  hopeFrame("hope-ivory", "Hope Ivory", "#f6f2e8", "#e6dfcd", "#6f7552", "#b3282d", "#fffdf8", "happy"),
  {
    id: "airmail",
    name: "Airmail",
    bg: (ctx, L) => {
      ctx.fillStyle = "#efe3c8";
      ctx.fillRect(0, 0, L.w, L.h);
      const b = 18;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, L.w, L.h);
      ctx.rect(b, b, L.w - b * 2, L.h - b * 2);
      ctx.clip("evenodd");
      const colors = ["#c8343a", "#efe3c8", "#24407e", "#efe3c8"];
      for (let i = -L.h; i < L.w + L.h; i += 30) {
        ctx.fillStyle = colors[Math.floor(i / 30 + 1000) % 4]!;
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 30, 0);
        ctx.lineTo(i + 30 - L.h, L.h);
        ctx.lineTo(i - L.h, L.h);
        ctx.fill();
      }
      ctx.restore();
    },
    slot: (ctx, r) => {
      ctx.strokeStyle = "#fbf6ea";
      ctx.lineWidth = 12;
      ctx.strokeRect(r.x - 6, r.y - 6, r.w + 12, r.h + 12);
      ctx.fillStyle = "#8a6a4a";
      for (let x = r.x - 8; x <= r.x + r.w + 8; x += 12) {
        ctx.fillRect(x, r.y - 15, 3, 3);
        ctx.fillRect(x, r.y + r.h + 12, 3, 3);
      }
      for (let y = r.y - 8; y <= r.y + r.h + 8; y += 12) {
        ctx.fillRect(r.x - 15, y, 3, 3);
        ctx.fillRect(r.x + r.w + 12, y, 3, 3);
      }
    },
    caption: (ctx, L, k) => {
      const { cx, cy } = capMid(L);
      centerText(ctx, "Memories", cx + 30 * k, cy - 30 * k, `700 ${54 * k}px Georgia, serif`, "#24407e");
      centerText(ctx, "to cherish", cx + 40 * k, cy + 24 * k, `italic 400 ${40 * k}px 'Brush Script MT', cursive`, "#c8343a");
      // postmark
      const px = Math.max(80 * k, cx - 170 * k);
      const py = cy + 40 * k;
      const r = 55 * k;
      ctx.strokeStyle = "#3b3b3b";
      ctx.lineWidth = 3 * k;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, r * 0.55, 0, Math.PI * 2);
      ctx.stroke();
      centerText(ctx, "A DAY TO", px, py - r * 0.75, `700 ${12 * k}px Arial`, "#3b3b3b");
      centerText(ctx, "REMEMBER", px, py + r * 0.75, `700 ${12 * k}px Arial`, "#3b3b3b");
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        ctx.moveTo(px + r + 10 * k, py - 14 * k + i * 14 * k);
        ctx.bezierCurveTo(px + r + 60 * k, py - 30 * k + i * 14 * k, px + r + 90 * k, py + i * 14 * k, px + r + 150 * k, py - 14 * k + i * 14 * k);
      }
      ctx.stroke();
    },
  },
  {
    id: "wedding",
    name: "Wedding Lace",
    bg: (ctx, L) => {
      ctx.fillStyle = "#4e1c20";
      ctx.fillRect(0, 0, L.w, L.h);
    },
    slot: (ctx, r) => {
      ctx.fillStyle = "#ffffff";
      const step = 18;
      const dot = (x: number, y: number) => {
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.fill();
      };
      for (let x = r.x; x <= r.x + r.w; x += step) {
        dot(x, r.y - 4);
        dot(x, r.y + r.h + 4);
      }
      for (let y = r.y; y <= r.y + r.h; y += step) {
        dot(r.x - 4, y);
        dot(r.x + r.w + 4, y);
      }
      ctx.fillStyle = "#4e1c20";
      for (let x = r.x; x <= r.x + r.w; x += step) {
        ctx.fillRect(x - 1.5, r.y - 10, 3, 3);
        ctx.fillRect(x - 1.5, r.y + r.h + 7, 3, 3);
      }
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 3;
      ctx.strokeRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2);
    },
    decorate: (ctx, L) => {
      ctx.fillStyle = "#f3e7e2";
      for (let x = 0; x < L.w; x += 24) {
        ctx.beginPath();
        ctx.arc(x + 12, L.h - 6, 12, Math.PI, 0);
        ctx.fill();
      }
      ctx.fillRect(0, L.h - 6, L.w, 6);
    },
    caption: (ctx, L, k, date) => {
      const { cx, cy } = capMid(L);
      centerText(ctx, "THE CELEBRATION OF", cx, cy - 50 * k, `400 ${18 * k}px Georgia, serif`, "#f3e7e2");
      centerText(ctx, "Forever & Always", cx, cy + 4 * k, `italic 400 ${52 * k}px 'Brush Script MT', cursive`, "#ffffff");
      centerText(ctx, date, cx, cy + 56 * k, `400 ${20 * k}px Georgia, serif`, "#f3e7e2");
    },
  },
  {
    id: "film",
    name: "Film Strip",
    bg: (ctx, L) => {
      ctx.fillStyle = "#151515";
      ctx.fillRect(0, 0, L.w, L.h);
      ctx.fillStyle = "#f4f1ea";
      for (let y = 14; y < L.h - 20; y += 40) {
        rr(ctx, 10, y, 18, 24, 4);
        ctx.fill();
        rr(ctx, L.w - 28, y, 18, 24, 4);
        ctx.fill();
      }
    },
    slot: plainBorder("#000000", 4),
    decorate: (ctx, L) => {
      L.slots.forEach((s, i) => {
        ctx.font = "700 14px 'Courier New', monospace";
        ctx.fillStyle = "#e0a63a";
        ctx.textAlign = "left";
        ctx.fillText(`${i + 1}A ▸`, s.x + 4, s.y + s.h + 18);
      });
    },
    caption: (ctx, L, k, date) => {
      const { cx, cy } = capMid(L);
      centerText(ctx, BRAND.title.toUpperCase(), cx, cy - 10 * k, `700 ${48 * k}px 'Courier New', monospace`, "#e0a63a");
      centerText(ctx, `${BRAND.sub.toUpperCase()} · ${date}`, cx, cy + 36 * k, `400 ${16 * k}px 'Courier New', monospace`, "#bdb6a6");
    },
  },
  ginghamFrame("red-gingham", "Red Gingham", "#ffffff", "#c8282e", "#b0242a"),
  ginghamFrame("blue-gingham", "Blue Gingham", "#ffffff", "#8fb2dc", "#3f6699"),
  ginghamFrame("pink-gingham", "Pink Gingham", "#fff7f8", "#f2b5c3", "#b85a74"),
  {
    id: "coquette",
    name: "Coquette Bow",
    bg: (ctx, L) => {
      ctx.fillStyle = "#fbfaf8";
      ctx.fillRect(0, 0, L.w, L.h);
    },
    slot: plainBorder("#d9d6d0", 3),
    decorate: (ctx, L) => {
      const s = Math.min(L.w, 900) / 600;
      const first = L.slots[0]!;
      const last = L.slots[L.slots.length - 1]!;
      bow(ctx, first.x + 10 * s, first.y + 6 * s, 50 * s);
      bow(ctx, last.x + last.w - 10 * s, last.y + last.h, 40 * s);
    },
    caption: (ctx, L, k, date) => {
      const { cx, cy } = capMid(L);
      centerText(ctx, "xoxo", cx, cy - 6 * k, `italic 400 ${64 * k}px 'Brush Script MT', cursive`, "#111111");
      centerText(ctx, date, cx, cy + 46 * k, `400 ${18 * k}px Georgia, serif`, "#555555");
    },
  },
  {
    id: "clip",
    name: "Clip Polaroid",
    bg: (ctx, L) => {
      ctx.fillStyle = "#f2f1ee";
      ctx.fillRect(0, 0, L.w, L.h);
    },
    slot: plainBorder("#e2e0db", 2),
    decorate: (ctx, L) => {
      const s = Math.min(L.w, 900) / 600;
      const cx = L.w / 2;
      const w = 180 * s;
      const grad = ctx.createLinearGradient(0, 0, 0, 44 * s);
      grad.addColorStop(0, "#d8d8d8");
      grad.addColorStop(0.5, "#8c8c8c");
      grad.addColorStop(1, "#c4c4c4");
      ctx.fillStyle = grad;
      rr(ctx, cx - w / 2, 0, w, 44 * s, 6 * s);
      ctx.fill();
      ctx.strokeStyle = "#7a7a7a";
      ctx.lineWidth = 6 * s;
      ctx.beginPath();
      ctx.moveTo(cx - w * 0.35, 4 * s);
      ctx.lineTo(cx - w * 0.25, -40 * s);
      ctx.moveTo(cx + w * 0.35, 4 * s);
      ctx.lineTo(cx + w * 0.25, -40 * s);
      ctx.stroke();
    },
    caption: (ctx, L, k, date) => {
      const { cx, cy } = capMid(L);
      centerText(ctx, BRAND.title, cx, cy - 8 * k, `italic 400 ${50 * k}px Georgia, serif`, "#2a2a2a");
      centerText(ctx, `${BRAND.sub} · ${date}`, cx, cy + 40 * k, `400 ${18 * k}px Arial, sans-serif`, "#777777");
    },
  },
  {
    id: "scrapbook",
    name: "Scrapbook",
    bg: (ctx, L) => {
      gingham(ctx, L.w, L.h, "#f6e6df", "#d9a79a", 8);
      ctx.strokeStyle = "rgba(170,60,60,0.35)";
      ctx.lineWidth = 2;
      for (let x = 0; x < L.w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, L.h);
        ctx.stroke();
      }
    },
    slot: plainBorder("#fffaf6", 16),
    caption: (ctx, L, k, date) => {
      const { cx, cy } = capMid(L);
      heart(ctx, cx - 110 * k, cy + 10 * k, 44 * k, "#a3121f");
      ctx.strokeStyle = "#8a8a8a";
      ctx.lineWidth = 4 * k;
      ctx.beginPath();
      ctx.moveTo(cx - 60 * k, cy + 20 * k);
      ctx.lineTo(cx + 120 * k, cy - 6 * k);
      ctx.stroke();
      ctx.fillStyle = "#a3121f";
      ctx.beginPath();
      ctx.arc(cx + 126 * k, cy - 7 * k, 10 * k, 0, Math.PI * 2);
      ctx.fill();
      centerText(ctx, date, cx, cy + 60 * k, `italic 400 ${20 * k}px Georgia, serif`, "#7a3b3b");
    },
  },
];

/** Draw a source cover-fit into a rect, optionally mirrored and grayscale. */
export function drawCover(ctx: Ctx, src: CanvasImageSource, sw: number, sh: number, r: Rect, mirror: boolean, bw: boolean) {
  if (!sw || !sh) {
    ctx.fillStyle = "#333";
    ctx.fillRect(r.x, r.y, r.w, r.h);
    return;
  }
  const scale = Math.max(r.w / sw, r.h / sh);
  const w = sw * scale;
  const h = sh * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  if (bw) ctx.filter = "grayscale(1)";
  if (mirror) {
    ctx.translate(r.x + r.w, r.y);
    ctx.scale(-1, 1);
  } else ctx.translate(r.x, r.y);
  ctx.drawImage(src, (r.w - w) / 2, (r.h - h) / 2, w, h);
  ctx.restore();
}

export type SlotSource = { src: CanvasImageSource; w: number; h: number; mirror: boolean } | null;

/** Render a full sheet. `source(i)` provides the image for slot i. */
export function renderSheet(ctx: Ctx, L: Layout, F: FrameStyle, source: (i: number) => SlotSource, bw: boolean) {
  ctx.save();
  ctx.clearRect(0, 0, L.w, L.h);
  F.bg(ctx, L);
  L.slots.forEach((r, i) => {
    const s = source(i);
    if (s) drawCover(ctx, s.src, s.w, s.h, r, s.mirror, bw);
    else {
      ctx.fillStyle = "#d8d4cc";
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    F.slot(ctx, r);
  });
  F.decorate?.(ctx, L);
  const k = Math.min(L.w / 600, L.caption.h / 300) * (L.w > 600 ? 1.2 : 1);
  F.caption(ctx, L, Math.max(0.6, k), new Date().toLocaleDateString());
  ctx.restore();
}
