import { useEffect, useRef, useState } from "react";
import { commands } from "../bindings";
import type { UsageBoard } from "./usage";
import { createUsagePoller } from "./usagePoller";

/** How often to check whether a refresh is due, so that time spent hidden counts. */
const DUE_CHECK_MS = 30_000;

/**
 * Every agent's plan usage, kept up to date while the page is visible. `setup` names the settings that
 * choose the agents' accounts; nothing is asked while it is null.
 */
export function useUsage(visible: boolean, setup: string | null) {
  const [{ board, refreshing }, setUsage] = useState<{ board: UsageBoard; refreshing: boolean }>({ board: {}, refreshing: false });
  const pollerRef = useRef<ReturnType<typeof createUsagePoller>>(null);
  pollerRef.current ??= createUsagePoller({
    fetch: (agent) => commands.agentUsage(agent),
    now: Date.now,
    onChange: (next, pending) => setUsage({ board: next, refreshing: pending > 0 }),
  });
  const poller = pollerRef.current;

  useEffect(() => {
    poller.setSetup(setup);
    if (!visible) return;
    poller.tick();
    const timer = window.setInterval(poller.tick, DUE_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [poller, visible, setup]);

  return { board, refreshing, refresh: poller.refresh };
}
