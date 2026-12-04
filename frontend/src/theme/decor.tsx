/**
 * Vintage-Christmas decorations as SVG, shared by the booth UI and the frame renderer
 * (frames.html). Everything is drawn in code: no image assets, works offline.
 */
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

// ---------- deterministic randomness so drawings are identical every render ----------
function rng(seed: number) {
  let a = seed * 2654435761;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- pine sprig (engraving style: stem + needles + side twigs) ----------
function sprigPath(len: number, seed: number, depth: number, ox: number, oy: number, rot: number, out: string[]) {
  const r = rng(seed);
  const bend = (r() - 0.5) * 0.35 * len;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const tf = (x: number, y: number): [number, number] => [ox + x * cos - y * sin, oy + x * sin + y * cos];
  const f = (n: number) => n.toFixed(1);
  // quadratic stem: x(t)=len*t, y(t)=2(1-t)t*bend
  const [sx, sy] = tf(0, 0), [cx, cy] = tf(len / 2, bend), [ex, ey] = tf(len, 0);
  out.push(`M${f(sx)} ${f(sy)}Q${f(cx)} ${f(cy)} ${f(ex)} ${f(ey)}`);
  const steps = Math.max(6, Math.floor(len / 4.5));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = len * t, y = 2 * (1 - t) * t * bend;
    const a = Math.atan2(2 * bend * (1 - 2 * t), len);
    const nl = len * 0.13 * (1 - 0.65 * t) * (0.75 + 0.5 * r());
    for (const side of [-1, 1]) {
      const na = a + side * (0.85 + r() * 0.35);
      const [px, py] = tf(x, y);
      const [qx, qy] = tf(x + Math.cos(na) * nl, y + Math.sin(na) * nl);
      out.push(`M${f(px)} ${f(py)}L${f(qx)} ${f(qy)}`);
    }
  }
  if (depth > 0) {
    [0.22, 0.4, 0.58, 0.74].forEach((t, k) => {
      const side = k % 2 ? 1 : -1;
      const x = len * t, y = 2 * (1 - t) * t * bend;
      const a = Math.atan2(2 * bend * (1 - 2 * t), len) + side * (0.55 + r() * 0.25);
      const [px, py] = tf(x, y);
      sprigPath(len * (0.5 - t * 0.28), seed * 7 + k + 1, depth - 1, px, py, rot + a, out);
    });
  }
}

export function PineSprig({
  x = 0, y = 0, length = 200, angle = 0, color = "currentColor", seed = 1, depth = 1, width = 1.4, opacity = 1,
}: { x?: number; y?: number; length?: number; angle?: number; color?: string; seed?: number; depth?: number; width?: number; opacity?: number }) {
  const d = useMemo(() => {
    const out: string[] = [];
    sprigPath(length, seed, depth, 0, 0, 0, out);
    return out.join("");
  }, [length, seed, depth]);
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`} opacity={opacity}>
      <path d={d} stroke={color} strokeWidth={width} strokeLinecap="round" fill="none" />
    </g>
  );
}

// ---------- sparkle star (4 long rays + 4 short) ----------
export function Sparkle({ x = 0, y = 0, r = 20, color = "currentColor", opacity = 1, rotate = 0 }: { x?: number; y?: number; r?: number; color?: string; opacity?: number; rotate?: number }) {
  const w = r * 0.1, s = r * 0.45, ws = s * 0.15;
  const star = (R: number, W: number) => `M0 ${-R}C${W} ${-W} ${W} ${-W} ${R} 0C${W} ${W} ${W} ${W} 0 ${R}C${-W} ${W} ${-W} ${W} ${-R} 0C${-W} ${-W} ${-W} ${-W} 0 ${-R}Z`;
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate})`} fill={color} opacity={opacity}>
      <path d={star(r, w)} />
      <path d={star(s, ws)} transform="rotate(45)" />
    </g>
  );
}

// ---------- snowflake ----------
export function Snowflake({ x = 0, y = 0, r = 20, color = "currentColor", opacity = 1, width = 1.6 }: { x?: number; y?: number; r?: number; color?: string; opacity?: number; width?: number }) {
  const arms = [0, 60, 120, 180, 240, 300];
  return (
    <g transform={`translate(${x} ${y})`} stroke={color} strokeWidth={width} strokeLinecap="round" opacity={opacity} fill="none">
      {arms.map((a) => (
        <g key={a} transform={`rotate(${a})`}>
          <path d={`M0 0V${-r}`} />
          <path d={`M0 ${-r * 0.45}l${-r * 0.22} ${-r * 0.2}M0 ${-r * 0.45}l${r * 0.22} ${-r * 0.2}`} />
          <path d={`M0 ${-r * 0.72}l${-r * 0.16} ${-r * 0.15}M0 ${-r * 0.72}l${r * 0.16} ${-r * 0.15}`} />
        </g>
      ))}
    </g>
  );
}

// ---------- lantern with candle glow (box 100 x 190) ----------
export function Lantern({ x = 0, y = 0, scale = 1, metal = "#2a2a22", glow = "#ffb35c" }: { x?: number; y?: number; scale?: number; metal?: string; glow?: string }) {
  const id = useMemo(() => `lg${Math.round(x * 13 + y * 7 + scale * 100)}`, [x, y, scale]);
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <defs>
        <radialGradient id={`${id}h`}>
          <stop offset="0" stopColor={glow} stopOpacity="0.55" />
          <stop offset="1" stopColor={glow} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff1c9" />
          <stop offset="0.6" stopColor={glow} />
          <stop offset="1" stopColor="#c8642c" />
        </linearGradient>
      </defs>
      <circle cx="50" cy="95" r="95" fill={`url(#${id}h)`} />
      <circle cx="50" cy="11" r="8" fill="none" stroke={metal} strokeWidth="3.5" />
      <path d="M36 32 L64 32 L58 19 L42 19 Z" fill={metal} />
      <rect x="25" y="32" width="50" height="8" rx="2" fill={metal} />
      <rect x="30" y="40" width="40" height="88" fill={`url(#${id}g)`} opacity="0.92" />
      <rect x="45" y="96" width="10" height="30" rx="2" fill="#f6ecd2" />
      <ellipse cx="50" cy="86" rx="4.5" ry="9" fill="#fff6d8" />
      <path d="M30 40V128M50 40V128M70 40V128" stroke={metal} strokeWidth="3" />
      <rect x="22" y="128" width="56" height="10" rx="2" fill={metal} />
      <path d="M27 138 L73 138 L66 152 L34 152 Z" fill={metal} />
    </g>
  );
}

// ---------- arched wooden double doors (box 200 x 240) ----------
export function WoodenDoors({ x = 0, y = 0, scale = 1, wood = "#6e4a2c", stone = "#d8cba8", iron = "#2c241c" }: { x?: number; y?: number; scale?: number; wood?: string; stone?: string; iron?: string }) {
  const id = useMemo(() => `dr${Math.round(x * 13 + y * 7 + scale * 100)}`, [x, y, scale]);
  const door = "M24 240 L24 96 A76 76 0 0 1 176 96 L176 240 Z";
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <defs>
        <clipPath id={id}><path d={door} /></clipPath>
      </defs>
      <path d="M8 240 L8 94 A92 92 0 0 1 192 94 L192 240" fill="none" stroke={stone} strokeWidth="16" />
      <path d={door} fill={wood} />
      <g clipPath={`url(#${id})`} stroke={iron} strokeOpacity="0.45" strokeWidth="2">
        {Array.from({ length: 9 }, (_, i) => <path key={i} d={`M${24 + (i + 1) * 15.2} 0V240`} />)}
      </g>
      <path d="M100 20V240" stroke={iron} strokeWidth="4" />
      <g clipPath={`url(#${id})`} fill={iron}>
        <rect x="24" y="128" width="152" height="9" />
        <rect x="24" y="200" width="152" height="9" />
      </g>
      <circle cx="88" cy="168" r="7" fill="none" stroke="#c9a24f" strokeWidth="3" />
      <circle cx="112" cy="168" r="7" fill="none" stroke="#c9a24f" strokeWidth="3" />
    </g>
  );
}

// ---------- vine garland across a width ----------
export function Garland({ x = 0, y = 0, width = 600, sag = 26, leaf = "#5b6b3a", berry = "#8e3426", seed = 3 }: { x?: number; y?: number; width?: number; sag?: number; leaf?: string; berry?: string; seed?: number }) {
  const { vine, leaves, berries } = useMemo(() => {
    const r = rng(seed);
    const swags = 3, sw = width / swags;
    let vine = `M0 0`;
    const leaves: { x: number; y: number; a: number; s: number }[] = [];
    const berries: { x: number; y: number }[] = [];
    for (let i = 0; i < swags; i++) {
      vine += `Q${i * sw + sw / 2} ${sag * 2} ${(i + 1) * sw} 0`;
      for (let k = 1; k < 12; k++) {
        const t = k / 12;
        const px = i * sw + sw * t, py = 2 * (1 - t) * t * sag * 2;
        const slope = Math.atan2(sag * 2 * 2 * (1 - 2 * t), sw) * (180 / Math.PI);
        leaves.push({ x: px, y: py, a: slope + (k % 2 ? -50 : 50) + (r() - 0.5) * 30, s: 0.8 + r() * 0.5 });
        if (r() < 0.3) berries.push({ x: px + (r() - 0.5) * 10, y: py + 6 + r() * 6 });
      }
    }
    return { vine, leaves, berries };
  }, [width, sag, seed]);
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d={vine} fill="none" stroke={leaf} strokeWidth="2.5" />
      {leaves.map((l, i) => (
        <ellipse key={i} cx={l.x} cy={l.y} rx={10 * l.s} ry={4 * l.s} fill={leaf} transform={`rotate(${l.a} ${l.x} ${l.y}) translate(${8 * l.s} 0)`} />
      ))}
      {berries.map((b, i) => <circle key={i} cx={b.x} cy={b.y} r="3.4" fill={berry} />)}
    </g>
  );
}

// ---------- film grain overlay ----------
// A static tiled noise image (public/grain.png). SVG feTurbulence looked the same but was
// re-rendered on every animation frame, which is slow on a full-screen kiosk.
export function Grain({ opacity = 0.16, blend = "overlay" as CSSProperties["mixBlendMode"], tile = 512 }) {
  return (
    <div
      className="pointer-events-none absolute inset-0"
      style={{ opacity, mixBlendMode: blend, backgroundImage: "url(/grain.png)", backgroundSize: `${tile}px ${tile}px` }}
      aria-hidden
    />
  );
}

// ---------- text that shrinks to fit its box (single line) ----------
export function FitText({ children, maxWidth, className = "", style }: { children: ReactNode; maxWidth: number; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const w = el.scrollWidth;
      setScale(w > maxWidth ? maxWidth / w : 1);
    };
    fit();
    document.fonts?.ready.then(fit);
  }, [children, maxWidth]);
  return (
    <div style={{ width: maxWidth, display: "flex", justifyContent: "center" }}>
      <div ref={ref} className={className} style={{ ...style, whiteSpace: "nowrap", transform: `scale(${scale})`, transformOrigin: "center" }}>
        {children}
      </div>
    </div>
  );
}

/** "Christmas" -> big script "C" overlapping tall serif "HRISTMAS" (the MULTIMEDIA / NAVIDAD look). */
export function Lockup({ text, scriptSize, serifSize, color, className = "" }: { text: string; scriptSize: number; serifSize: number; color?: string; className?: string }) {
  const first = text.slice(0, 1);
  const rest = text.slice(1).toUpperCase();
  return (
    <span className={`inline-flex items-end ${className}`} style={{ color, lineHeight: 1 }}>
      <span className="font-script" style={{ fontSize: scriptSize, marginRight: -scriptSize * 0.16, transform: `translateY(${scriptSize * 0.1}px)` }}>{first}</span>
      <span className="font-display" style={{ fontSize: serifSize, letterSpacing: "-0.01em" }}>{rest}</span>
    </span>
  );
}
