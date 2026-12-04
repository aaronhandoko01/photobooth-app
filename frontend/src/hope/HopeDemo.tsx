/** Preview page for the mascot: http://127.0.0.1:8000/#hope (dev: :5173) */
import { useState } from "react";
import { Hope } from "./Hope";
import type { HopeMood } from "./shape";

const MOODS: HopeMood[] = ["neutral", "happy", "excited", "curious", "resting", "sad", "side", "back"];

export default function HopeDemo() {
  const [mood, setMood] = useState<HopeMood>("neutral");
  return (
    <main className="paper min-h-dvh p-10 font-arial lowercase text-beige">
      <h1 className="font-script text-5xl normal-case">Hope</h1>
      <p className="mb-8 text-sm text-beige/70">{"<Hope mood=\"…\" size={…} />"} · click a state</p>
      <div className="mb-10 flex flex-col items-center gap-4">
        <Hope mood={mood} size={320} />
        <div className="flex flex-wrap justify-center gap-2">
          {MOODS.map((m) => (
            <button key={m} onClick={() => setMood(m)}
              className={`rounded-full border-2 border-ink px-4 py-2 text-sm font-bold shadow-[3px_3px_0_var(--ink)] ${m === mood ? "bg-beige text-maroon" : "bg-cream text-ink"}`}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-4 gap-6">
        {MOODS.map((m) => (
          <div key={m} className="flex flex-col items-center rounded-2xl border-2 border-beige/20 p-2">
            <Hope mood={m} size={180} />
            <span className="text-sm font-bold">{m}</span>
          </div>
        ))}
      </div>
    </main>
  );
}
