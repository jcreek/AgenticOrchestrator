import { openUrl } from "@tauri-apps/plugin-opener";
import { platform, type Platform } from "../state/platform";

type ClickLike = Pick<MouseEvent, "button" | "ctrlKey" | "metaKey">;

/** Terminal text can be anything, so only web addresses are links, and only a deliberate click opens one. */
export function linkToOpen(event: ClickLike, uri: string, target: Platform = platform): string | null {
  const modifier = target === "macos" ? event.metaKey : event.ctrlKey;
  if (event.button !== 0 || !modifier) return null;
  try {
    const url = new URL(uri);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function openLink(event: MouseEvent, uri: string): void {
  const url = linkToOpen(event, uri);
  if (url) openUrl(url).catch(() => undefined);
}

/** Shows where a link goes, since a program can give it any text. */
export function linkHint(uri: string, target: Platform = platform): string {
  return `${uri}\n${target === "macos" ? "Cmd" : "Ctrl"}+click to open`;
}
