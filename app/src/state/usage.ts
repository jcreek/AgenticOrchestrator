import type { Agent, AgentUsage_Serialize as AgentUsage, Reset, UsageWindow_Serialize as UsageWindow } from "../bindings";
import { AGENTS } from "./agents";

export const REFRESH_MS = 5 * 60_000;
/** How long figures stay on show while newer ones cannot be read. */
export const KEEP_MS = 30 * 60_000;

const WARNING_PERCENT = 80;
const CRITICAL_PERCENT = 95;

export type UsageLevel = "normal" | "warning" | "critical";

export interface UsageEntry {
  usage: AgentUsage;
  /** Epoch ms when `usage` was read. */
  readAt: number;
  /** Why the latest refresh failed, while `usage` still holds the figures from before it. */
  failure: string | null;
}

export type UsageBoard = Partial<Record<Agent, UsageEntry>>;

/** The entry after a refresh: one failed refresh does not blank figures that are still recent. */
export function mergeUsage(before: UsageEntry | undefined, usage: AgentUsage, now: number): UsageEntry {
  if (usage.state === "unavailable" && !usage.costly && before?.usage.state === "available" && now - before.readAt < KEEP_MS) {
    return { ...before, failure: usage.reason };
  }
  return { usage, readAt: now, failure: null };
}

/** Installed agents with a result, in the app's usual order. */
export function installedUsage(board: UsageBoard): [Agent, UsageEntry][] {
  return AGENTS.flatMap((agent) => {
    const entry = board[agent];
    return entry && entry.usage.state !== "notInstalled" ? [[agent, entry] as [Agent, UsageEntry]] : [];
  });
}

/** Epoch ms when the window starts again, or null when the agent did not give an exact time. */
function resetTime(reset: Reset | null): number | null {
  if (!reset || reset.kind === "text") return null;
  const at = reset.kind === "epoch" ? reset.value * 1000 : Date.parse(reset.value);
  return Number.isNaN(at) ? null : at;
}

/** Whether the window has started again since it was read, so its figure no longer says anything. */
export function hasReset(window: UsageWindow, now: number): boolean {
  const at = resetTime(window.resets);
  return at !== null && at <= now;
}

/** When the entry's windows started again, for those that have since they were read. */
export function passedResets(entry: UsageEntry, now: number): number[] {
  if (entry.usage.state !== "available") return [];
  return entry.usage.windows.filter((window) => hasReset(window, now)).map((window) => resetTime(window.resets)!);
}

export interface Headline {
  /** Use of the account-wide limit that will stop the agent first; null when there is no current figure. */
  percent: number | null;
  /** A limit on only some models is nearly used up. */
  otherNearLimit: boolean;
  /** The latest refresh failed, so the figure is from before it. */
  old: boolean;
}

export function headline(entry: UsageEntry, now: number): Headline {
  const windows = entry.usage.state === "available" ? entry.usage.windows.filter((window) => !hasReset(window, now)) : [];
  const accountWide = windows.filter((window) => window.accountWide).map((window) => window.usedPercent);
  return {
    percent: accountWide.length > 0 ? Math.max(...accountWide) : null,
    otherNearLimit: windows.some((window) => !window.accountWide && window.usedPercent >= CRITICAL_PERCENT),
    old: entry.failure !== null,
  };
}

export function usageLevel(percent: number): UsageLevel {
  if (percent >= CRITICAL_PERCENT) return "critical";
  return percent >= WARNING_PERCENT ? "warning" : "normal";
}

/** Rounded down, so that only a used-up limit reads 100%. */
export const formatPercent = (percent: number) => `${Math.floor(percent)}%`;

/** When the window starts again, e.g. "resets Fri 25 Dec, 03:00"; null when the agent did not say. */
export function formatReset(reset: Reset | null, now: number, locale?: string, timeZone?: string): string | null {
  if (!reset) return null;
  if (reset.kind === "text") return `resets ${reset.value}`;
  const at = resetTime(reset);
  if (at === null) return null;
  if (at <= now) return "has reset since";
  const day = (time: number) => new Date(time).toLocaleDateString(locale, { timeZone });
  const date: Intl.DateTimeFormatOptions = day(at) === day(now) ? {} : { weekday: "short", day: "numeric", month: "short" };
  return `resets ${new Date(at).toLocaleString(locale, { ...date, hour: "2-digit", minute: "2-digit", timeZone })}`;
}
