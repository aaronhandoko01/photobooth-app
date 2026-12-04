/**
 * <Hope mood="happy" size={140} /> — animated mascot built from the official PNG poses.
 *
 * Moods (animation per the brief):
 *   neutral  float + gentle bob; now and then turns around using side/back poses
 *   happy    bounces upward with a wiggle (her raised arms read as waving)
 *   excited  jumps with a slight spin + rising glowing particles
 *   curious  tilts her head and looks around (turns left/right)
 *   resting  slow breathing, gentle vertical movement
 *   sad      droops slightly with a subtle tremble
 *   side/back  orientation poses (also used inside the idle turn-around)
 * Pose changes cross-fade with a small pop. Proportions are never stretched (object-contain, square box).
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { HOPE_ART, preloadHopeArt, type HopeMood } from "./shape";

const MOTION: Record<HopeMood, string> = {
  neutral: "hope-float",
  side: "hope-float",
  back: "hope-float",
  happy: "hope-happy",
  excited: "hope-excited",
  curious: "hope-curious",
  resting: "hope-breathe",
  sad: "hope-sad",
};

/** Idle turn-around: front → side → back → side (mirrored) → front. */
const TURN: { pose: HopeMood; flip: boolean }[] = [
  { pose: "side", flip: false },
  { pose: "back", flip: false },
  { pose: "side", flip: true },
  { pose: "neutral", flip: false },
];

export function Hope({
  mood = "neutral",
  size = 140,
  className,
  turnAround = true,
}: {
  mood?: HopeMood;
  size?: number;
  className?: string;
  /** Allow the occasional turn-around while idle (neutral). */
  turnAround?: boolean;
}) {
  const [pose, setPose] = useState<HopeMood>(mood);
  const [prev, setPrev] = useState<HopeMood | null>(null);
  const [flip, setFlip] = useState(false);
  const poseRef = useRef(pose);

  useEffect(() => preloadHopeArt(), []);

  // Cross-fade to a new pose
  const show = (next: HopeMood, mirrored = false) => {
    if (next !== poseRef.current) {
      setPrev(poseRef.current);
      poseRef.current = next;
      setPose(next);
    }
    setFlip(mirrored);
  };
  useEffect(() => {
    show(mood);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mood]);
  useEffect(() => {
    if (!prev) return;
    const t = setTimeout(() => setPrev(null), 380);
    return () => clearTimeout(t);
  }, [prev, pose]);

  // Idle: turn around every ~8-12 s
  useEffect(() => {
    if (mood !== "neutral" || !turnAround) return;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const schedule = () => {
      timers.push(
        setTimeout(() => {
          TURN.forEach((step, i) => timers.push(setTimeout(() => show(step.pose, step.flip), i * 260)));
          timers.push(setTimeout(schedule, TURN.length * 260));
        }, 8000 + Math.random() * 4000),
      );
    };
    schedule();
    return () => {
      timers.forEach(clearTimeout);
      timers = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mood, turnAround]);

  // Curious: look left / right
  useEffect(() => {
    if (mood !== "curious") return;
    const t = setInterval(() => setFlip((f) => !f), 2200);
    return () => clearInterval(t);
  }, [mood]);

  return (
    <div className={cn("pointer-events-none relative select-none", className)} style={{ width: size, height: size }} aria-hidden>
      {/* soft glow behind her */}
      <div className="hope-halo absolute left-[18%] top-[22%] h-[64%] w-[64%] rounded-full" />
      <div className={cn("absolute inset-0", MOTION[mood])}>
        <div className={cn("absolute inset-0", mood === "sad" && "hope-tremble")}>
          <div className="absolute inset-0 transition-transform duration-300 ease-out" style={{ transform: `scaleX(${flip ? -1 : 1})` }}>
            {prev && <img key={`p-${prev}`} src={HOPE_ART[prev]} alt="" draggable={false} className="hope-out absolute inset-0 h-full w-full object-contain" />}
            <img key={pose} src={HOPE_ART[pose]} alt="" draggable={false} className="hope-in absolute inset-0 h-full w-full object-contain" />
          </div>
        </div>
      </div>
      {mood === "excited" && <Particles />}
    </div>
  );
}

const PARTICLES = [
  { l: 18, d: 0, s: 7 }, { l: 32, d: 0.5, s: 5 }, { l: 50, d: 0.2, s: 8 }, { l: 66, d: 0.8, s: 5 },
  { l: 80, d: 0.35, s: 6 }, { l: 26, d: 1.1, s: 4 }, { l: 58, d: 1.3, s: 6 }, { l: 74, d: 1.6, s: 4 },
];
function Particles() {
  return (
    <div className="absolute inset-0 overflow-visible">
      {PARTICLES.map((p, i) => (
        <span
          key={i}
          className="hope-particle absolute rounded-full"
          style={{ left: `${p.l}%`, bottom: "22%", width: p.s, height: p.s, animationDelay: `${p.d}s`, ["--dx" as string]: `${(i % 2 ? 1 : -1) * (8 + i * 4)}px` } as CSSProperties}
        />
      ))}
    </div>
  );
}

/** Keepsake-style speech bubble that pops in next to Hope. */
export function HopeSays({ children, side = "left", className }: { children: ReactNode; side?: "left" | "right" | "top" | "bottomLeft" | "bottomRight"; className?: string }) {
  // outer: pops in (and takes the caller's position classes) · inner: the bubble, gently swaying with Hope
  return (
    <div className={cn("animate-in zoom-in fade-in relative w-max max-w-56 text-sm duration-300", className)}>
      <div className="hope-says rounded-2xl border-2 border-ink bg-cream px-4 py-2 font-bold text-ink shadow-[3px_3px_0_var(--ink)]">
        {children}
        <span
          className={cn(
            "absolute h-3 w-3 rotate-45 border-ink bg-cream",
            side === "left" && "-left-[7px] top-1/2 -translate-y-1/2 border-b-2 border-l-2",
            side === "right" && "-right-[7px] top-1/2 -translate-y-1/2 border-r-2 border-t-2",
            side === "top" && "-bottom-[7px] left-1/2 -translate-x-1/2 border-b-2 border-r-2",
            side === "bottomLeft" && "-bottom-[7px] left-5 border-b-2 border-r-2",
            side === "bottomRight" && "-bottom-[7px] right-5 border-b-2 border-r-2",
          )}
        />
      </div>
    </div>
  );
}

/** Hope with a speech bubble floating up-right of her at a playful angle (tail points down at her). */
export function HopeWithBubble({ mood, size, text, className }: { mood: HopeMood; size: number; text: ReactNode; className?: string }) {
  return (
    <div className={cn("pointer-events-none relative", className)} style={{ width: size, height: size }}>
      <Hope mood={mood} size={size} />
      <div className="hope-bubble absolute z-10" style={{ left: size * 0.56, top: size * 0.16 }}>
        <HopeSays side="bottomLeft">{text}</HopeSays>
      </div>
    </div>
  );
}
