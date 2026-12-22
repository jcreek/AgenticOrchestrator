import type { Agent, AgentUsage_Serialize as AgentUsage } from "../bindings";
import { AGENTS } from "./agents";
import { errorMessage } from "./errors";
import { REFRESH_MS, mergeUsage, passedResets, type UsageBoard } from "./usage";

/** Decides when each agent is asked for its usage. The caller supplies the clock and calls `tick`. */
export function createUsagePoller(options: {
  fetch: (agent: Agent) => Promise<AgentUsage>;
  now: () => number;
  onChange: (board: UsageBoard, pending: number) => void;
}) {
  let setup: string | null = null;
  let board: UsageBoard = {};
  let running = new Set<Agent>();
  let lastRefresh: number | null = null;
  /** Agents that spend a model turn on answering; not asked again unless the user does. */
  const costly = new Set<Agent>();
  /** Resets already followed by a refresh, so one that is reported again does not cause a loop. */
  const followedResets = new Set<string>();

  const ask = (agents: readonly Agent[]) => {
    const asked = running;
    for (const agent of agents) {
      if (asked.has(agent)) continue;
      asked.add(agent);
      void options
        .fetch(agent)
        .catch((error: unknown): AgentUsage => ({ state: "unavailable", reason: errorMessage(error), costly: false }))
        .then((usage) => {
          if (usage.state === "unavailable" && usage.costly) costly.add(agent);
          // Asked under an earlier setup, so it may be about another account.
          if (asked !== running) return;
          asked.delete(agent);
          board = { ...board, [agent]: mergeUsage(board[agent], usage, options.now()) };
          options.onChange(board, running.size);
        });
    }
    options.onChange(board, running.size);
  };

  const justReset = (agent: Agent) => {
    const entry = board[agent];
    const fresh = (entry ? passedResets(entry, options.now()) : []).map((at) => `${agent} ${at}`).filter((key) => !followedResets.has(key));
    for (const key of fresh) followedResets.add(key);
    return fresh.length > 0;
  };

  return {
    /** Names the settings that choose the agents' accounts. Changing them discards what was read before. */
    setSetup(next: string | null) {
      if (next === setup) return;
      setup = next;
      board = {};
      running = new Set();
      lastRefresh = null;
      options.onChange(board, 0);
    },
    /** Asks the agents that are due: all of them every `REFRESH_MS`, and one whose limit has just reset. */
    tick() {
      if (setup === null) return;
      const due = lastRefresh === null || options.now() - lastRefresh >= REFRESH_MS;
      if (due) lastRefresh = options.now();
      const agents = AGENTS.filter((agent) => !costly.has(agent) && (due || justReset(agent)));
      if (agents.length > 0) ask(agents);
    },
    /** Asks every agent now, at the user's request. */
    refresh() {
      if (setup === null) return;
      lastRefresh = options.now();
      ask(AGENTS);
    },
  };
}
