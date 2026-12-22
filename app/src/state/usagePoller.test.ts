import { expect, it, vi } from "vitest";
import type { Agent, AgentUsage_Serialize as AgentUsage, Reset } from "../bindings";
import { AGENTS } from "./agents";
import { REFRESH_MS, type UsageBoard } from "./usage";
import { createUsagePoller } from "./usagePoller";

const START = 1_800_000_000_000;

const figures = (usedPercent: number, resets: Reset | null = null): AgentUsage => ({
  state: "available",
  plan: null,
  provider: null,
  notes: [],
  windows: [{ label: "w", usedPercent, resets, accountWide: true }],
});

function setup(reply: (agent: Agent) => AgentUsage = () => figures(1)) {
  const test = { now: START, board: {} as UsageBoard, pending: 0, waiting: [] as { agent: Agent; answer: (usage: AgentUsage) => void }[] };
  const fetch = vi.fn((agent: Agent) => new Promise<AgentUsage>((answer) => test.waiting.push({ agent, answer })));
  const poller = createUsagePoller({
    fetch,
    now: () => test.now,
    onChange: (board, pending) => Object.assign(test, { board, pending }),
  });
  const settle = async () => {
    for (const { agent, answer } of test.waiting.splice(0)) answer(reply(agent));
    await new Promise((done) => setTimeout(done));
  };
  return Object.assign(test, { fetch, poller, settle });
}

it("asks every agent at the start and then only when due", async () => {
  const test = setup();
  test.poller.setSetup("a");
  test.poller.tick();
  expect(test.fetch).toHaveBeenCalledTimes(AGENTS.length);
  await test.settle();
  expect(test.pending).toBe(0);
  test.now += REFRESH_MS - 1;
  test.poller.tick();
  expect(test.fetch).toHaveBeenCalledTimes(AGENTS.length);
  test.now += 1;
  test.poller.tick();
  expect(test.fetch).toHaveBeenCalledTimes(AGENTS.length * 2);
});

it("asks nothing until the settings are known", () => {
  const test = setup();
  test.poller.tick();
  test.poller.refresh();
  expect(test.fetch).not.toHaveBeenCalled();
});

it("does not ask an agent that has not answered yet", () => {
  const test = setup();
  test.poller.setSetup("a");
  test.poller.tick();
  test.poller.refresh();
  expect(test.fetch).toHaveBeenCalledTimes(AGENTS.length);
});

it("asks once more when a limit resets, even if the same reset is reported again", async () => {
  const reset: Reset = { kind: "epoch", value: START / 1000 + 60 };
  const test = setup((agent) => figures(100, agent === "codex" ? reset : null));
  test.poller.setSetup("a");
  test.poller.tick();
  await test.settle();
  test.fetch.mockClear();
  test.now += 61_000;
  test.poller.tick();
  expect(test.fetch.mock.calls).toEqual([["codex"]]);
  await test.settle();
  test.now += 30_000;
  test.poller.tick();
  expect(test.fetch).toHaveBeenCalledOnce();
});

it("stops asking automatically after a reply that cost a model turn, but still on request", async () => {
  const test = setup((agent) => (agent === "claude" ? { state: "unavailable", reason: "update", costly: true } : figures(1)));
  test.poller.setSetup("a");
  test.poller.tick();
  await test.settle();
  test.fetch.mockClear();
  test.now += REFRESH_MS;
  test.poller.tick();
  expect(test.fetch.mock.calls.flat()).toEqual(["codex", "hermes"]);
  await test.settle();
  test.poller.refresh();
  expect(test.fetch).toHaveBeenCalledWith("claude");
});

it("discards figures and late replies from an earlier setup", async () => {
  const test = setup(() => figures(2));
  test.poller.setSetup("a");
  test.poller.tick();
  const late = test.waiting.splice(0);
  test.poller.setSetup("b");
  expect(test.board).toEqual({});
  test.poller.tick();
  expect(test.fetch).toHaveBeenCalledTimes(AGENTS.length * 2);
  for (const { answer } of late) answer(figures(99));
  await new Promise((done) => setTimeout(done));
  expect(test.board).toEqual({});
  expect(test.pending).toBe(AGENTS.length);
  await test.settle();
  expect(test.board.claude?.usage).toEqual(figures(2));
});

it("reports a failed call as unavailable", async () => {
  let board: UsageBoard = {};
  const poller = createUsagePoller({ fetch: () => Promise.reject(new Error("no")), now: () => START, onChange: (next) => (board = next) });
  poller.setSetup("a");
  poller.tick();
  await new Promise((done) => setTimeout(done));
  expect(board.codex?.usage.state).toBe("unavailable");
});
