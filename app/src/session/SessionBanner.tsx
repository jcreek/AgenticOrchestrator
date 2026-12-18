import { useState } from "react";
import { KILLED_EXIT_CODE, type Agent, type StartMode, type WorkspaceStatus_Serialize } from "../bindings";
import { AGENT_NAME, AGENTS, canPick, canResume as agentCanResume, resumeLabel, unavailableReason } from "../state/agents";
import { isWindows } from "../state/platform";
import { useNow } from "../state/hooks";
import type { ClaudeLaunch, Summary, Workspace } from "../state/model";
import { formatAgo, isCrash } from "../state/status";
import { StatusIcon, WarningIcon } from "../shell/StatusIcon";

interface Props {
  workspace: Workspace;
  summary: Summary | undefined;
  status: WorkspaceStatus_Serialize | undefined;
  unavailable: boolean;
  launch: ClaudeLaunch | undefined;
  onStart: (start: StartMode) => void;
  onChangeAgent: (agent: Agent) => Promise<void>;
  onRemove: () => void;
  onRetryStatus: () => void;
}

function Ago({ since }: { since: number }) {
  const now = useNow();
  return <>{formatAgo(now - since)}</>;
}

interface StartProps {
  agent: Agent;
  canResume: boolean;
  onStart: (start: StartMode) => void;
  onChangeAgent: (agent: Agent) => Promise<void>;
}

/** The agent picker and start buttons shown whenever nothing is running in the tab. */
function StartButtons({ agent, canResume, onStart, onChangeAgent }: StartProps) {
  // Held until the new agent is saved, so a start cannot race the change and launch the old agent.
  const [changing, setChanging] = useState(false);
  const change = (next: Agent) => {
    setChanging(true);
    onChangeAgent(next).finally(() => setChanging(false));
  };
  return (
    <>
      <select
        className="select select-sm"
        aria-label="Agent"
        value={agent}
        disabled={changing}
        onChange={(event) => change(event.target.value as Agent)}
      >
        {AGENTS.map((choice) => {
          const reason = unavailableReason(choice, isWindows);
          return (
            <option key={choice} value={choice} disabled={reason !== null && choice !== agent}>
              {reason ? `${AGENT_NAME[choice]} (${reason})` : AGENT_NAME[choice]}
            </option>
          );
        })}
      </select>
      {canResume && (
        <button type="button" className="btn btn-sm btn-primary" disabled={changing} onClick={() => onStart("resume")}>
          {resumeLabel(agent)}
        </button>
      )}
      {canPick(agent) && (
        <button type="button" className="btn btn-sm" disabled={changing} onClick={() => onStart("pick")}>
          Pick a session…
        </button>
      )}
      <button
        type="button"
        className={`btn btn-sm${canResume ? "" : " btn-primary"}`}
        disabled={changing}
        onClick={() => onStart("fresh")}
      >
        Start fresh
      </button>
    </>
  );
}

export function SessionBanner({ workspace, summary, status, unavailable, launch, onStart, onChangeAgent, onRemove, onRetryStatus }: Props) {
  const agent = workspace.agent;
  const name = AGENT_NAME[agent];
  const canResume = agentCanResume(workspace);
  const start = <StartButtons agent={agent} canResume={canResume} onStart={onStart} onChangeAgent={onChangeAgent} />;
  const place = summary?.kind === "worktree" ? "worktree" : "folder";

  if (summary?.folderMissing) {
    return (
      <div className="banner banner-danger" role="alert">
        <WarningIcon color="var(--status-crashed)" />
        <span className="banner-text">
          <span className="banner-title">Folder not found: {workspace.path}</span>
          <span className="banner-detail">
            The folder was moved, renamed or deleted. This session cannot start until it is back.
          </span>
        </span>
        <button type="button" className="btn btn-sm" onClick={onRemove}>
          Remove from list
        </button>
      </div>
    );
  }

  if (!launch) {
    return (
      <div className="banner" role="status">
        <StatusIcon kind="idle" />
        <span className="banner-text">
          <span className="banner-title">{name} is not running</span>
          <span className="banner-detail">
            {canResume
              ? agent === "codex"
                ? "Continue Codex's latest session in this folder, or start a new one."
                : "Resume the last conversation, or start a new one."
              : `Start ${name} in this ${place}.`}
          </span>
        </span>
        {start}
      </div>
    );
  }

  const exitedThisLaunch = status?.status === "exited" && status.since >= launch.startedAt;
  if (exitedThisLaunch && isCrash(status.exitCode)) {
    return (
      <div className="banner banner-danger" role="alert">
        <WarningIcon color="var(--status-crashed)" />
        <span className="banner-text">
          <span className="banner-title">{name} exited unexpectedly</span>
          <span className="banner-detail">
            Exit code {status.exitCode} · <Ago since={status.since} /> · the {place} and its changes are untouched
          </span>
        </span>
        {start}
      </div>
    );
  }

  if (exitedThisLaunch) {
    const stopped = status.exitCode === KILLED_EXIT_CODE;
    return (
      <div className="banner" role="status">
        <StatusIcon kind="idle" />
        <span className="banner-text">
          <span className="banner-title">{stopped ? `${name} was stopped` : `${name} has exited`}</span>
          <span className="banner-detail">
            {stopped || status.exitCode === null ? "" : `Exit code ${status.exitCode} · `}
            <Ago since={status.since} />
          </span>
        </span>
        {start}
      </div>
    );
  }

  // Only Claude Code's status comes from a query that can fail; the others follow their output.
  if (unavailable && status && agent === "claude") {
    return (
      <div className="banner" role="alert">
        <StatusIcon kind="unknown" />
        <span className="banner-text">
          <span className="banner-title">Cannot read this session’s state</span>
          <span className="banner-detail">
            The terminal still works. This tab will not flash or notify until the state can be read again.
          </span>
        </span>
        <button type="button" className="btn btn-sm" onClick={onRetryStatus}>
          Retry
        </button>
      </div>
    );
  }

  return null;
}
