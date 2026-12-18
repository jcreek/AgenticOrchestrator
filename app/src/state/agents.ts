import type { Agent, ToolCheck } from "../bindings";
import type { Workspace } from "./model";

export const AGENTS: readonly Agent[] = ["claude", "codex", "hermes"];

export const AGENT_NAME: Record<Agent, string> = {
  claude: "Claude Code",
  codex: "Codex",
  hermes: "Hermes",
};

/** Short name for tab strips and terminal tabs. */
export const AGENT_SHORT: Record<Agent, string> = {
  claude: "Claude",
  codex: "Codex",
  hermes: "Hermes",
};

/** Characters a Windows batch file cannot take in an argument; mirrors the backend's check. */
const BATCH_METACHARACTERS = /["&|<>^%!\r\n]/;

/** Whether the workspace's agent has a conversation to pick up: by saved id, or Codex's latest in the folder. */
export function canResume(workspace: Workspace, agent: Agent = workspace.agent): boolean {
  switch (agent) {
    case "claude":
      return workspace.claudeSessionId !== null;
    case "hermes":
      return workspace.hermesSessionId !== null;
    case "codex":
      return workspace.continuable.includes("codex");
  }
}

/** Whether the agent has its own picker of the sessions in the folder. Hermes's lists every project's. */
export function canPick(agent: Agent): boolean {
  return agent === "codex";
}

/** Codex continues its latest session in the folder rather than one the app named. */
export function resumeLabel(agent: Agent): string {
  return agent === "codex" ? "Continue latest session" : "Resume conversation";
}

/** Why the agent cannot run here at all, or null when it can. */
export function unavailableReason(agent: Agent, windows: boolean): string | null {
  return agent === "hermes" && windows ? "not available on Windows" : null;
}

/**
 * A hint that the agent was not found on PATH. It can still be picked: the lookup can miss a
 * working install, and starting it reports the real error.
 */
export function missingHint(agent: Agent, tools: ToolCheck | null): string | null {
  return tools && !tools[agent] ? "not found on PATH" : null;
}

/** The agent New Session starts with: the default, unless it is missing and another is installed. */
export function initialAgent(preferred: Agent, tools: ToolCheck | null, windows: boolean): Agent {
  const usable = (agent: Agent) => !unavailableReason(agent, windows) && !missingHint(agent, tools);
  if (usable(preferred)) return preferred;
  return AGENTS.find(usable) ?? (unavailableReason(preferred, windows) ? "claude" : preferred);
}

/** Why the starting prompt cannot be passed to the agent, or null when it can. */
export function promptProblem(agent: Agent, prompt: string, tools: ToolCheck | null): string | null {
  if (!tools?.batchAgents.includes(agent) || !BATCH_METACHARACTERS.test(prompt)) return null;
  return `${AGENT_NAME[agent]} is installed as a batch file here, so the starting prompt cannot contain quotes, &, |, <, >, ^, %, ! or line breaks. Type it into the session instead.`;
}
