export type Platform = "macos" | "other";

export function detectPlatform(value: string): Platform {
  return /Mac|iPhone|iPad/i.test(value) ? "macos" : "other";
}

export const platform: Platform = detectPlatform(typeof navigator === "undefined" ? "" : navigator.platform);

export function detectWindows(value: string): boolean {
  return /^Win/i.test(value);
}

/** Hermes does not run natively on Windows. */
export const isWindows: boolean = detectWindows(typeof navigator === "undefined" ? "" : navigator.platform);
