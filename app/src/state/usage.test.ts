import { describe, expect, it } from "vitest";
import type { AgentUsage_Serialize as AgentUsage, UsageWindow_Serialize as UsageWindow } from "../bindings";
import { KEEP_MS, formatPercent, formatReset, headline, installedUsage, mergeUsage, passedResets, usageLevel } from "./usage";

const available = (...percents: number[]): AgentUsage => ({
  state: "available",
  plan: null,
  provider: null,
  windows: percents.map((usedPercent, index) => ({ label: `w${index}`, usedPercent, resets: null, accountWide: true })),
  notes: [],
});
const unavailable: AgentUsage = { state: "unavailable", reason: "offline", costly: false };
const NOW = Date.parse("2026-12-22T18:00:00Z");

describe("mergeUsage", () => {
  it("replaces figures with newer ones and clears an earlier failure", () => {
    const before = { usage: available(1), readAt: 0, failure: "offline" };
    expect(mergeUsage(before, available(2), 10)).toEqual({ usage: available(2), readAt: 10, failure: null });
  });

  it("keeps recent figures, with their time, when a refresh fails", () => {
    const before = { usage: available(1), readAt: 5, failure: null };
    expect(mergeUsage(before, unavailable, 10)).toEqual({ usage: available(1), readAt: 5, failure: "offline" });
  });

  it("drops figures that are too old, and has none to keep at first", () => {
    const before = { usage: available(1), readAt: 0, failure: null };
    expect(mergeUsage(before, unavailable, KEEP_MS).usage).toEqual(unavailable);
    expect(mergeUsage(undefined, unavailable, 1).usage).toEqual(unavailable);
  });

  it("replaces figures with the explanation when asking used a model turn", () => {
    const before = { usage: available(1), readAt: 0, failure: null };
    const costly: AgentUsage = { state: "unavailable", reason: "update", costly: true };
    expect(mergeUsage(before, costly, 1).usage).toEqual(costly);
  });

  it("does not keep the figures of an agent that has been uninstalled", () => {
    const before = { usage: available(1), readAt: 0, failure: null };
    expect(mergeUsage(before, { state: "notInstalled" }, 1).usage.state).toBe("notInstalled");
  });
});

describe("headline", () => {
  const window = (usedPercent: number, changes: Partial<UsageWindow> = {}): UsageWindow => ({ label: "w", usedPercent, resets: null, accountWide: true, ...changes });
  const entry = (windows: UsageWindow[], failure: string | null = null) => ({
    usage: { state: "available", plan: null, provider: null, notes: [], windows } as AgentUsage,
    readAt: NOW,
    failure,
  });
  const at = (time: number) => ({ kind: "epoch", value: time / 1000 }) as const;

  it("shows the limit closest to being used up", () => {
    expect(headline(entry([window(1), window(99), window(50)]), NOW)).toEqual({ percent: 99, otherNearLimit: false, old: false });
    expect(headline({ usage: unavailable, readAt: NOW, failure: null }, NOW).percent).toBeNull();
  });

  it("leaves out limits past their reset, showing no figure rather than 0%", () => {
    const passed = window(100, { resets: at(NOW - 1000) });
    expect(headline(entry([passed, window(20, { resets: at(NOW + 1000) })]), NOW).percent).toBe(20);
    expect(headline(entry([passed]), NOW).percent).toBeNull();
    expect(headline(entry([window(100, { resets: { kind: "iso", value: "2026-12-22T17:59:59Z" } })]), NOW).percent).toBeNull();
    expect(headline(entry([window(100, { resets: { kind: "text", value: "Dec 1 at 3am" } })]), NOW).percent).toBe(100);
  });

  it("flags another limit that is nearly used up without showing it as the agent's own", () => {
    const model = (percent: number, resets: UsageWindow["resets"] = null) => window(percent, { accountWide: false, resets });
    expect(headline(entry([window(34), model(100)]), NOW)).toMatchObject({ percent: 34, otherNearLimit: true });
    expect(headline(entry([window(34), model(94)]), NOW).otherNearLimit).toBe(false);
    expect(headline(entry([window(34), model(100, at(NOW - 1000))]), NOW).otherNearLimit).toBe(false);
  });

  it("is marked old after a failed refresh", () => {
    expect(headline(entry([window(34)], "offline"), NOW).old).toBe(true);
  });

  it("lists the resets that have passed", () => {
    const past = NOW - 1000;
    expect(passedResets(entry([window(1, { resets: at(past) }), window(2, { resets: at(NOW + 1000) }), window(3)]), NOW)).toEqual([past]);
  });
});

describe("what is shown", () => {
  it("lists installed agents in order, including unavailable ones", () => {
    const entry = (usage: AgentUsage) => ({ usage, readAt: 0, failure: null });
    const board = { hermes: entry(unavailable), codex: entry({ state: "notInstalled" }), claude: entry(available(1)) };
    expect(installedUsage(board).map(([agent]) => agent)).toEqual(["claude", "hermes"]);
  });

  it("warns from 80% and is critical from 95%", () => {
    expect([79.9, 80, 94.9, 95, 120].map(usageLevel)).toEqual(["normal", "warning", "warning", "critical", "critical"]);
  });

  it("never rounds up to a full limit", () => {
    expect([99.9, 100, 0].map(formatPercent)).toEqual(["99%", "100%", "0%"]);
  });
});

describe("formatReset", () => {
  const format = (value: Parameters<typeof formatReset>[0]) => formatReset(value, NOW, "en-GB", "Europe/London");

  it("shows only the time today and the date otherwise", () => {
    expect(format({ kind: "iso", value: "2026-12-22T23:00:00+00:00" })).toBe("resets 23:00");
    expect(format({ kind: "epoch", value: Date.parse("2026-12-25T03:00:00Z") / 1000 })).toMatch(/^resets Fri,? 25 Dec,? (at )?03:00$/);
  });

  it("keeps the agent's own wording and copes with missing, bad or past times", () => {
    expect(format({ kind: "text", value: "Dec 25 at 3am" })).toBe("resets Dec 25 at 3am");
    expect(format(null)).toBeNull();
    expect(format({ kind: "iso", value: "soon" })).toBeNull();
    expect(format({ kind: "epoch", value: NOW / 1000 - 1 })).toBe("has reset since");
  });
});
