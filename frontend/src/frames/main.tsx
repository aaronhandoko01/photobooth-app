/** Dev-only page used by scripts/build_frames.py: /frames.html?design=evergreen&slots=[...]&title=... */
import { createRoot } from "react-dom/client";
import "../index.css";
import { DESIGNS, type Slot } from "./FrameArt";

const q = new URLSearchParams(location.search);
const design = DESIGNS[q.get("design") ?? ""];
const slots = JSON.parse(q.get("slots") ?? "[]") as Slot[];
document.body.style.cursor = "default";

function Page() {
  if (!design) return <pre>Unknown design. Options: {Object.keys(DESIGNS).join(", ")}</pre>;
  const C = design.Component;
  return <C slots={slots} title={q.get("title") ?? "Christmas"} kicker={q.get("kicker") ?? "Merry"} subtitle={q.get("subtitle") ?? ""} date={q.get("date") ?? ""} />;
}

createRoot(document.getElementById("root")!).render(<Page />);
// Signal readiness once fonts are loaded and FitText has measured.
document.fonts.ready.then(() => setTimeout(() => ((window as unknown as { __frameReady: boolean }).__frameReady = true), 300));
