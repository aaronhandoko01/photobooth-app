import { useEffect, useRef } from "react";
import type { Keys } from "./api";

/** next = highlight the next option (▼, like Tab) · prev = previous option (▲) · confirm = press it (■). */
export type Action = "next" | "prev" | "confirm" | "cancel";

/** Maps clicker/keyboard keys to actions. Ignores key-repeat, debounces double presses,
 *  swallows browser defaults (Tab focus moves, PageDown scroll, Space click). */
export function useClicker(keys: Keys | null, onAction: (a: Action) => void, debounceMs = 350) {
  const handler = useRef(onAction);
  handler.current = onAction;
  const last = useRef(0);

  useEffect(() => {
    if (!keys) return;
    const prev = keys.prev ?? keys.back ?? [];
    const confirm = keys.confirm ?? [];
    const onKey = (e: KeyboardEvent) => {
      // Shift+Tab is the usual "go back" — treat it as prev even though Tab alone confirms.
      const a: Action | null =
        e.key === "Tab" && e.shiftKey ? "prev"
        : confirm.includes(e.key) ? "confirm"
        : keys.next.includes(e.key) ? "next"
        : prev.includes(e.key) ? "prev"
        : keys.cancel.includes(e.key) ? "cancel"
        : null;
      if (!a) return;
      e.preventDefault();
      if (e.repeat) return;
      const now = performance.now();
      if (now - last.current < debounceMs) return;
      last.current = now;
      handler.current(a);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, debounceMs]);
}
