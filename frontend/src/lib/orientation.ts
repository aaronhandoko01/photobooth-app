import { useSyncExternalStore } from "react";

/** Screen orientation. "right"/"left" = monitor mounted vertically, app rotated 90° to match. */
export type Orientation = "landscape" | "right" | "left";
const ORDER: Orientation[] = ["landscape", "right", "left"];
export const ORIENTATION_LABEL: Record<Orientation, string> = {
  landscape: "landscape",
  right: "portrait (rotated right)",
  left: "portrait (rotated left)",
};

let current: Orientation = "landscape";
const subs = new Set<() => void>();

export function setOrientation(o: Orientation, persist = true) {
  if (!ORDER.includes(o)) return;
  current = o;
  subs.forEach((f) => f());
  if (persist) {
    fetch("/api/display", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orientation: o }) }).catch(() => {});
  }
}
export const nextOrientation = () => setOrientation(ORDER[(ORDER.indexOf(current) + 1) % ORDER.length]!);
export const useOrientation = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => current,
  );
