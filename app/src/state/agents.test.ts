import { describe, expect, it } from "vitest";
import type { ToolCheck } from "../bindings";
import type { Workspace } from "./model";
import { canPick, canResume, initialAgent, missingHint, promptProblem, resumeLabel, unavailableReason } from "./agents";

const workspace = (changes: Partial<Workspace> = {}): Workspace => ({
  id: "w",
  name: "alpha",
  path: "/repos/alpha",
  claudeSessionId: null,
  createdWorktree: null,
  notes: "",
  agent: "claude",
  hermesSessionId: null,
  continuable: [],
  ...changes,
});

const tools = (changes: Partial<ToolCheck> = {}): ToolCheck => ({
  claude: true,
  codex: true,
  hermes: true,
  git: true,
  code: true,
  batchAgents: [],
  ...changes,
});

describe("canResume", () => {
  it("needs a saved id for Claude Code and Hermes and a past run for Codex", () => {
    expect(canResume(workspace())).toBe(false);
    expect(canResume(workspace({ claudeSessionId: "c" }))).toBe(true);
    expect(canResume(workspace({ agent: "hermes", claudeSessionId: "c" }))).toBe(false);
    expect(canResume(workspace({ agent: "hermes", hermesSessionId: "h" }))).toBe(true);
    expect(canResume(workspace({ agent: "codex" }))).toBe(false);
    expect(canResume(workspace({ agent: "codex", continuable: ["codex"] }))).toBe(true);
  });

  it("labels Codex's resume as continuing its latest session", () => {
    expect(resumeLabel("codex")).toBe("Continue latest session");
    expect(resumeLabel("hermes")).toBe("Resume conversation");
  });

  it("offers a session picker only for Codex, whose picker is limited to the folder", () => {
    expect(canPick("codex")).toBe(true);
    expect(canPick("hermes")).toBe(false);
    expect(canPick("claude")).toBe(false);
  });
});

describe("agent availability", () => {
  it("blocks only Hermes on Windows and merely hints at agents missing from PATH", () => {
    expect(unavailableReason("hermes", true)).toBe("not available on Windows");
    expect(unavailableReason("hermes", false)).toBeNull();
    expect(unavailableReason("codex", true)).toBeNull();
    expect(missingHint("codex", tools({ codex: false }))).toBe("not found on PATH");
    expect(missingHint("claude", null)).toBeNull();
  });

  it("falls back from a missing default to the first installed agent", () => {
    expect(initialAgent("codex", tools(), false)).toBe("codex");
    expect(initialAgent("codex", tools({ codex: false }), false)).toBe("claude");
    expect(initialAgent("hermes", tools({ claude: false }), true)).toBe("codex");
    expect(initialAgent("claude", tools({ claude: false, codex: false, hermes: false }), false)).toBe("claude");
    expect(initialAgent("hermes", tools({ claude: false, codex: false }), true)).toBe("claude");
  });
});

describe("promptProblem", () => {
  it("refuses batch metacharacters only for agents installed as batch files", () => {
    expect(promptProblem("codex", 'fix "this"', tools())).toBeNull();
    expect(promptProblem("codex", 'fix "this"', tools({ batchAgents: ["codex"] }))).toMatch(/batch file/);
    expect(promptProblem("codex", "fix the build", tools({ batchAgents: ["codex"] }))).toBeNull();
  });
});
