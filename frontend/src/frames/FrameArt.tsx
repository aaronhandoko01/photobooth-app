/**
 * Strip frame artwork, 600 x 1800 px. Rendered by scripts/build_frames.py through Chrome;
 * the photo slots are punched out (made transparent) afterwards, so anything drawn under a
 * slot is hidden. Text comes from config.yaml → theme.
 */
import type { ReactNode } from "react";
import { FitText, Garland, Grain, Lantern, Lockup, PineSprig, Snowflake, Sparkle, WoodenDoors } from "../theme/decor";

export type Slot = [number, number, number, number];
export type FrameProps = { slots: Slot[]; title: string; kicker: string; subtitle: string; date: string };

const W = 600;
const H = 1800;

function Canvas({ background, children, grain = 0.22 }: { background: string; children: ReactNode; grain?: number }) {
  return (
    <div id="frame" style={{ position: "relative", width: W, height: H, overflow: "hidden", background }}>
      {children}
      <Grain opacity={grain} />
    </div>
  );
}

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: "absolute", inset: 0 }}>
      {children}
    </svg>
  );
}

function SlotBorders({ slots, color, width = 3, inset = 7 }: { slots: Slot[]; color: string; width?: number; inset?: number }) {
  return (
    <>
      {slots.map(([x, y, w, h], i) => (
        <rect key={i} x={x - inset} y={y - inset} width={w + inset * 2} height={h + inset * 2} fill="none" stroke={color} strokeWidth={width} rx="3" />
      ))}
    </>
  );
}

const footerTop = (slots: Slot[]) => {
  const [, y, , h] = slots[slots.length - 1];
  return y + h + 10;
};

function Subtitle({ subtitle, date, color, top }: { subtitle: string; date: string; color: string; top: number }) {
  return (
    <div style={{ position: "absolute", left: 0, top, width: W, display: "flex", flexDirection: "column", alignItems: "center", color }}>
      <FitText maxWidth={520} className="font-body" style={{ fontSize: 19, fontWeight: 600, letterSpacing: "0.38em", textTransform: "uppercase" }}>
        {subtitle}
      </FitText>
      {date && <div className="font-body" style={{ fontSize: 15, letterSpacing: "0.2em", marginTop: 8, opacity: 0.85 }}>{date}</div>}
    </div>
  );
}

// ---------- 1. Evergreen (green, like "Navidad") ----------
function Evergreen({ slots, title, subtitle, date }: FrameProps) {
  const ft = footerTop(slots);
  const cream = "#efe3c2";
  return (
    <Canvas background="linear-gradient(180deg, #4a6832 0%, #3d5a2a 55%, #2f4722 100%)">
      <Svg>
        {/* faint engraved pine behind everything */}
        <PineSprig x={-40} y={1720} length={420} angle={-62} seed={11} depth={2} color="#2a401c" width={2} opacity={0.7} />
        <PineSprig x={640} y={1700} length={400} angle={-118} seed={5} depth={2} color="#2a401c" width={2} opacity={0.7} />
        <PineSprig x={-30} y={60} length={260} angle={20} seed={8} depth={1} color="#2a401c" width={1.8} opacity={0.7} />
        <PineSprig x={630} y={40} length={260} angle={160} seed={9} depth={1} color="#2a401c" width={1.8} opacity={0.7} />
        <SlotBorders slots={slots} color={cream} />
        <Snowflake x={40} y={ft + 40} r={20} color={cream} opacity={0.9} />
        <Snowflake x={560} y={ft + 40} r={20} color={cream} opacity={0.9} />
        <Snowflake x={64} y={ft + 250} r={14} color={cream} opacity={0.8} />
        <Snowflake x={536} y={ft + 250} r={14} color={cream} opacity={0.8} />
        <Snowflake x={300} y={28} r={13} color={cream} opacity={0.85} />
      </Svg>
      <div style={{ position: "absolute", top: ft + 14, left: 40 }}>
        <FitText maxWidth={520}>
          <Lockup text={title} scriptSize={176} serifSize={112} color={cream} />
        </FitText>
      </div>
      <Subtitle subtitle={subtitle} date={date} color={cream} top={ft + 232} />
    </Canvas>
  );
}

// ---------- 2. Manger (deep red, like "Away in a Manger") ----------
function Manger({ slots, title, kicker, subtitle, date }: FrameProps) {
  const ft = footerTop(slots);
  const sage = "#bccfbb";
  const peach = "#e39b7b";
  return (
    <Canvas background="radial-gradient(ellipse at 50% 40%, #9a3a29 0%, #842f22 60%, #5e2018 100%)" grain={0.3}>
      <Svg>
        <PineSprig x={-20} y={ft + 300} length={230} angle={-70} seed={21} depth={2} color={peach} width={1.5} opacity={0.85} />
        <PineSprig x={620} y={ft + 300} length={230} angle={-110} seed={22} depth={2} color={peach} width={1.5} opacity={0.85} />
        <PineSprig x={-20} y={-10} length={170} angle={40} seed={23} depth={1} color={peach} width={1.4} opacity={0.75} />
        <PineSprig x={620} y={-10} length={170} angle={140} seed={24} depth={1} color={peach} width={1.4} opacity={0.75} />
        <SlotBorders slots={slots} color="#f1dcc6" width={2} inset={6} />
        <Sparkle x={505} y={ft + 50} r={30} color={sage} />
        <Sparkle x={95} y={ft + 175} r={20} color={sage} />
        <Sparkle x={300} y={30} r={16} color={sage} />
      </Svg>
      <div style={{ position: "absolute", top: ft + 18, left: 0, width: W, display: "flex", flexDirection: "column", alignItems: "center", color: sage }}>
        <div className="font-display" style={{ fontSize: 96, lineHeight: 1, letterSpacing: "-0.01em" }}>{kicker}</div>
        <FitText maxWidth={500}>
          <span className="font-script" style={{ fontSize: 112, lineHeight: 1.05 }}>{title}</span>
        </FitText>
      </div>
      <Subtitle subtitle={subtitle} date={date} color={sage} top={ft + 222} />
    </Canvas>
  );
}

// ---------- 3. Candlelight (dark teal + lantern glow) ----------
function Candlelight({ slots, title, kicker, subtitle, date }: FrameProps) {
  const ft = footerTop(slots);
  const cream = "#f2e3c4";
  const peach = "#eba27f";
  return (
    <Canvas background={`radial-gradient(circle at 16% ${((ft + 120) / H) * 100}%, rgba(255,170,90,0.35), transparent 32%), linear-gradient(180deg, #213433 0%, #1a2a29 60%, #122020 100%)`} grain={0.26}>
      <Svg>
        <Lantern x={22} y={ft + 18} scale={1.25} metal="#0f1716" glow="#ffb35c" />
        <SlotBorders slots={slots} color={cream} width={2} inset={6} />
        <Sparkle x={40} y={32} r={14} color="#d9b45a" />
        <Sparkle x={560} y={30} r={18} color="#d9b45a" />
        <Sparkle x={560} y={ft + 270} r={14} color="#d9b45a" />
      </Svg>
      <div style={{ position: "absolute", top: ft + 22, left: 168, width: 410, display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div className="font-script" style={{ fontSize: 74, color: peach, lineHeight: 1 }}>{kicker}</div>
        <FitText maxWidth={400}>
          <span className="font-display" style={{ fontSize: 108, fontStyle: "italic", color: cream, lineHeight: 1 }}>{title}</span>
        </FitText>
      </div>
      <div style={{ position: "absolute", top: ft + 212, left: 168, width: 410, display: "flex", flexDirection: "column", alignItems: "center", color: cream }}>
        <FitText maxWidth={400} className="font-body" style={{ fontSize: 17, fontWeight: 600, letterSpacing: "0.34em", textTransform: "uppercase" }}>
          {subtitle}
        </FitText>
        {date && <div className="font-body" style={{ fontSize: 14, letterSpacing: "0.2em", marginTop: 8, opacity: 0.85 }}>{date}</div>}
      </div>
    </Canvas>
  );
}

// ---------- 4. Wooden Doors (cream paper, vine garland, arched doors) ----------
function Doors({ slots, title, kicker, subtitle, date }: FrameProps) {
  const ft = footerTop(slots);
  const olive = "#3b4a2a";
  const berry = "#8e3426";
  return (
    <Canvas background="radial-gradient(ellipse at 50% 45%, #f4ecd6 0%, #ece1c4 70%, #dccfae 100%)" grain={0.2}>
      <Svg>
        <Garland x={0} y={8} width={600} sag={14} leaf="#55663a" berry={berry} seed={4} />
        <SlotBorders slots={slots} color={olive} width={2} inset={6} />
        <WoodenDoors x={24} y={ft + 40} scale={0.92} wood="#6e4a2c" stone="#bfae86" iron="#2c241c" />
        <Sparkle x={124} y={ft + 22} r={16} color="#c9a24f" />
      </Svg>
      <div style={{ position: "absolute", top: ft + 26, left: 216, width: 370, display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div className="font-script" style={{ fontSize: 64, color: berry, lineHeight: 1 }}>{kicker}</div>
        <FitText maxWidth={360}>
          <Lockup text={title} scriptSize={130} serifSize={86} color={olive} />
        </FitText>
        <div style={{ marginTop: 18, color: olive, display: "flex", flexDirection: "column", alignItems: "center" }}>
          <FitText maxWidth={350} className="font-body" style={{ fontSize: 15, fontWeight: 600, letterSpacing: "0.3em", textTransform: "uppercase" }}>
            {subtitle}
          </FitText>
          {date && <div className="font-body" style={{ fontSize: 13, letterSpacing: "0.18em", marginTop: 6, opacity: 0.85 }}>{date}</div>}
        </div>
      </div>
    </Canvas>
  );
}

export const DESIGNS: Record<string, { title: string; order: number; Component: (p: FrameProps) => ReactNode }> = {
  evergreen: { title: "Evergreen", order: 1, Component: Evergreen },
  manger: { title: "Manger", order: 2, Component: Manger },
  candlelight: { title: "Candlelight", order: 3, Component: Candlelight },
  doors: { title: "Wooden Doors", order: 4, Component: Doors },
};
