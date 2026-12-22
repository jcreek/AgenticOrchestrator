import { getCurrentWebview } from "@tauri-apps/api/webview";
import { type RefObject, useEffect, useRef, useState } from "react";
import { errorMessage } from "../state/errors";
import { platform, type Platform } from "../state/platform";

export interface Point {
  x: number;
  y: number;
}

/**
 * Where a drop landed in page pixels. Tauri reports window points on macOS and device pixels on
 * Windows; the page is zoomed by the app's own setting on both.
 */
export function pagePoint(
  { x, y }: Point,
  view: { innerWidth: number; outerWidth: number; devicePixelRatio: number },
  target: Platform = platform,
): Point {
  const scale = target === "macos" ? view.innerWidth / view.outerWidth : 1 / view.devicePixelRatio;
  return { x: x * scale, y: y * scale };
}

/** Receives files dropped on the element while `enabled`. `over` is true while files are held above it. */
export function useFileDrop(ref: RefObject<HTMLElement | null>, enabled: boolean, onDrop: (paths: string[]) => Promise<void>) {
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;

  useEffect(() => {
    if (!enabled) return;
    const inside = (position: Point) => {
      const { x, y } = pagePoint(position, window);
      const target = document.elementFromPoint(x, y);
      return target !== null && (ref.current?.contains(target) ?? false);
    };
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "leave") return setOver(false);
      const here = inside(payload.position);
      setOver(here && payload.type !== "drop");
      if (payload.type !== "drop" || !here || payload.paths.length === 0) return;
      setError(null);
      drop.current(payload.paths).catch((caught: unknown) => setError(errorMessage(caught)));
    });
    return () => {
      setOver(false);
      unlisten.then((stop) => stop(), () => undefined);
    };
  }, [ref, enabled]);

  return { over, error, dismiss: () => setError(null) };
}
