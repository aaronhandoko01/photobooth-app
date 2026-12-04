/** Small shared pieces of the booth screen: the clicker legend and the visible step timer. */
import { useEffect, useRef, useState } from "react";
import { cn } from "./lib/utils";

/**
 * Drawing of the event clicker (■ ▲ ▼ ☀, top to bottom) with what each button does right now.
 * Buttons without a label are dimmed, so guests see at a glance which ones to use.
 */
export function ClickerLegend({ up, down, confirm, big, callout, className }: { up?: string; down?: string; confirm: string; big?: boolean; callout?: boolean; className?: string }) {
  const rows: { key: string; icon: React.ReactNode; label?: string }[] = [
    { key: "confirm", icon: <span className={cn("block rounded-[3px] border-[3px] border-white", big ? "h-5 w-8" : "h-3.5 w-6")} />, label: confirm },
    { key: "up", icon: <Chevron up big={big} />, label: up },
    { key: "down", icon: <Chevron big={big} />, label: down },
    { key: "laser", icon: <span className={cn("leading-none text-orange-500", big ? "text-3xl" : "text-xl")}>✺</span> },
  ];
  return (
    <div className={cn("flex items-stretch gap-3", className)}>
      <div className={cn("flex flex-col items-center rounded-[3rem] border-4 border-ink bg-[#1d1d1f] shadow-[4px_4px_0_var(--ink)]", big ? "w-24 px-3 pb-8 pt-4" : "w-16 px-2 pb-5 pt-3")}>
        <span className={cn("rounded-full bg-neutral-400", big ? "mb-3 h-1.5 w-5" : "mb-2 h-1 w-4")} />
        <div className="flex flex-col gap-1">
          {rows.map((r) => (
            <div
              key={r.key}
              className={cn(
                "flex items-center justify-center rounded-lg border border-black/40 bg-neutral-500",
                big ? "h-14 w-[4.5rem]" : "h-10 w-12",
                r.key === "confirm" && "bg-neutral-400 ring-4 ring-gold",
                r.key === "confirm" && callout && "clicker-press bg-gold/90",
                !r.label && (callout ? "opacity-25" : "opacity-40"),
              )}
            >
              {r.icon}
            </div>
          ))}
        </div>
      </div>
      <div className={cn("flex flex-col gap-1", big ? "pt-[2.35rem]" : "pt-[1.6rem]")}>
        {rows.map((r) => (
          <div key={r.key} className={cn("flex items-center font-black text-beige", big ? "h-14 text-2xl" : "h-10 text-base", r.key === "confirm" && "text-gold")}>
            {r.label ?? ""}
          </div>
        ))}
      </div>
    </div>
  );
}

function Chevron({ up, big }: { up?: boolean; big?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={cn(big ? "h-8 w-8" : "h-6 w-6", !up && "rotate-180")} fill="none" stroke="white" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 15l7-7 7 7" />
    </svg>
  );
}

/**
 * Visible countdown ring. Calls onDone once when it reaches 0. Remount (change `key`) to restart.
 * `deadline` (performance.now() ms) = a timer shared across screens, owned by the parent (which also
 * moves the deadline on while paused). Without it the ring counts `seconds` from mount.
 * `paused` freezes it (e.g. while the camera is missing).
 */
export function StepTimer({ seconds, deadline, onDone, paused, label, className }: { seconds: number; deadline?: number; onDone: () => void; paused?: boolean; label?: string; className?: string }) {
  const done = useRef(onDone);
  done.current = onDone;
  const fired = useRef(false);
  const leftRef = useRef(seconds); // own mode: remaining time when last paused/resumed (wall clock, no drift)
  const [ownLeft, setOwnLeft] = useState(seconds);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (paused) return;
    const start = performance.now();
    const base = leftRef.current;
    const t = setInterval(() => {
      const n = performance.now();
      setNow(n);
      leftRef.current = Math.max(0, base - (n - start) / 1000);
      setOwnLeft(leftRef.current);
    }, 100);
    return () => clearInterval(t);
  }, [paused]);
  const left = deadline !== undefined ? Math.max(0, Math.min(seconds, (deadline - now) / 1000)) : ownLeft;
  useEffect(() => {
    if (left <= 0 && !paused && !fired.current) {
      fired.current = true;
      done.current();
    }
  }, [left, paused]);
  const shown = Math.ceil(left);
  const text = shown >= 60 ? `${Math.floor(shown / 60)}:${String(shown % 60).padStart(2, "0")}` : String(shown);
  const R = 30;
  const C = 2 * Math.PI * R;
  const urgent = left <= 10;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className={cn("relative h-[4.5rem] w-[4.5rem] shrink-0", urgent && !paused && "animate-pulse")}>
        <svg viewBox="0 0 72 72" className="h-full w-full -rotate-90">
          <circle cx="36" cy="36" r={R} fill="var(--cream)" stroke="var(--ink)" strokeWidth="4" />
          <circle cx="36" cy="36" r={R} fill="none" stroke={urgent ? "var(--maroon)" : "var(--gold)"} strokeWidth="7"
            strokeDasharray={C} strokeDashoffset={C * (1 - left / seconds)} strokeLinecap="round" className="transition-[stroke-dashoffset] duration-100" />
        </svg>
        <span className={cn("absolute inset-0 flex items-center justify-center font-black", text.length > 2 ? "text-lg" : "text-2xl", urgent ? "text-maroon" : "text-ink")}>
          {text}
        </span>
      </div>
      {label && <span className="text-sm font-bold leading-tight text-beige">{label}</span>}
    </div>
  );
}
