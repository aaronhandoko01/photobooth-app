/**
 * Fits the booth to the screen. For a monitor mounted vertically ("right"/"left") the whole app is
 * rotated 90° and given the tall size. Sets data-tall / data-wide, which drive the `tall:` / `wide:`
 * Tailwind variants (media queries can't be used: they still see the un-rotated window), and
 * --app-w / --app-h, which replace vw / vh units.
 */
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { nextOrientation, setOrientation, useOrientation, type Orientation } from "./lib/orientation";

const TallContext = createContext(false);
/** True when the booth is laid out for a tall (portrait) screen. */
export const useTall = () => useContext(TallContext);

export function Oriented({ children }: { children: ReactNode }) {
  const o = useOrientation();
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then((c: { orientation?: Orientation }) => c.orientation && setOrientation(c.orientation, false))
      .catch(() => {});
  }, []);
  // Operator shortcut: O cycles landscape → rotated right → rotated left.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "o" || e.key === "O") && !e.repeat && !e.metaKey && !e.ctrlKey) nextOrientation();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const rotated = o !== "landscape";
  const w = rotated ? vp.h : vp.w;
  const h = rotated ? vp.w : vp.h;
  const tall = h > w;
  const wide = !tall && w >= 768;
  const style = (
    rotated
      ? {
          "--app-w": `${w}px`,
          "--app-h": `${h}px`,
          position: "fixed",
          top: 0,
          left: 0,
          width: w,
          height: h,
          overflow: "hidden",
          transformOrigin: "0 0",
          transform: o === "right" ? `translate(${vp.w}px, 0) rotate(90deg)` : `translate(0, ${vp.h}px) rotate(-90deg)`,
        }
      : { "--app-w": "100vw", "--app-h": "100dvh", height: "100dvh", overflow: "hidden" }
  ) as unknown as CSSProperties;

  return (
    <div data-tall={tall || undefined} data-wide={wide || undefined} data-orientation={o} className="@container" style={style}>
      <TallContext.Provider value={tall}>{children}</TallContext.Provider>
    </div>
  );
}
