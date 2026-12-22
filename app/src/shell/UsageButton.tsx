import { Fragment, useEffect, useRef, useState } from "react";
import type { Agent, UsageWindow_Serialize as UsageWindow } from "../bindings";
import { AGENT_NAME, AGENT_SHORT } from "../state/agents";
import { formatAgo } from "../state/status";
import { formatPercent, formatReset, hasReset, headline, installedUsage, usageLevel, type UsageBoard, type UsageEntry } from "../state/usage";
import "./UsageButton.css";

interface Props {
  board: UsageBoard;
  refreshing: boolean;
  now: number;
  inert: boolean;
  onRefresh: () => void;
}

const POPOVER_ID = "usage-details";
/** Matches the width in UsageButton.css. */
const POPOVER_WIDTH = 340;
const EDGE = 8;

/** Each installed agent's tightest limit in the status bar, opening the details of them all. */
export function UsageButton({ board, refreshing, now, inert, onRefresh }: Props) {
  const [anchor, setAnchor] = useState<{ bottom: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const open = anchor !== null;
  const entries = installedUsage(board);

  useEffect(() => setAnchor(null), [inert]);

  useEffect(() => {
    if (!open) return;
    popoverRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!popoverRef.current?.contains(target) && !buttonRef.current?.contains(target)) setAnchor(null);
    };
    const dismiss = () => setAnchor(null);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, [open]);

  if (entries.length === 0) return null;

  const toggle = () => {
    if (open) return setAnchor(null);
    const rect = buttonRef.current!.getBoundingClientRect();
    const left = Math.max(EDGE, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - EDGE));
    setAnchor({ bottom: window.innerHeight - rect.top + 4, left });
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="usage-button"
        inert={inert}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? POPOVER_ID : undefined}
        title="Plan usage"
        onClick={toggle}
      >
        {entries.map(([agent, entry], index) => (
          <Fragment key={agent}>
            {index > 0 && <span aria-hidden="true"> · </span>}
            <Headline agent={agent} entry={entry} now={now} />
          </Fragment>
        ))}
      </button>
      {anchor && (
        <div
          ref={popoverRef}
          id={POPOVER_ID}
          className="usage-popover"
          role="dialog"
          aria-label="Plan usage"
          tabIndex={-1}
          style={anchor}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            setAnchor(null);
            buttonRef.current?.focus();
          }}
          onBlur={(event) => {
            const to = event.relatedTarget;
            if (to && !event.currentTarget.contains(to) && to !== buttonRef.current) setAnchor(null);
          }}
        >
          {entries.map(([agent, entry]) => (
            <AgentSection key={agent} agent={agent} entry={entry} now={now} />
          ))}
          <div className="usage-footer">
            <span className="muted" role="status">
              {refreshing ? "Refreshing…" : `Updated ${formatAgo(now - Math.max(...entries.map(([, entry]) => entry.readAt)))}`}
            </span>
            {/* Stays focusable while refreshing, so keyboard focus is not lost. */}
            <button type="button" className="btn btn-sm" aria-disabled={refreshing} onClick={() => !refreshing && onRefresh()}>
              Refresh
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function Headline({ agent, entry, now }: { agent: Agent; entry: UsageEntry; now: number }) {
  const { percent, otherNearLimit, old } = headline(entry, now);
  return (
    <span>
      <span className={percent === null ? undefined : `usage-${usageLevel(percent)}`}>
        {AGENT_SHORT[agent]} {percent === null ? "–" : formatPercent(percent)}
      </span>
      {old && " (old)"}
      {otherNearLimit && (
        <span className="usage-critical" role="img" aria-label=", a limit for some models is nearly used up">
          !
        </span>
      )}
    </span>
  );
}

function AgentSection({ agent, entry, now }: { agent: Agent; entry: UsageEntry; now: number }) {
  const { usage, failure, readAt } = entry;
  const account = usage.state === "available" ? [usage.provider, usage.plan].filter(Boolean).join(" · ") : "";
  return (
    <section className="usage-agent" aria-label={AGENT_NAME[agent]}>
      <div className="usage-row">
        <h2>{AGENT_NAME[agent]}</h2>
        <span className="muted">{account}</span>
      </div>
      {usage.state === "unavailable" && <p className="muted">{usage.reason}</p>}
      {usage.state === "available" && (
        <>
          {usage.windows.map((window, index) => (
            <Meter key={index} agent={agent} window={window} now={now} />
          ))}
          {usage.notes.map((note) => (
            <p key={note} className="muted">
              {note}
            </p>
          ))}
        </>
      )}
      {failure && (
        <p className="usage-warning">
          Could not refresh; last updated {formatAgo(now - readAt)}. {failure}
        </p>
      )}
    </section>
  );
}

function Meter({ agent, window, now }: { agent: Agent; window: UsageWindow; now: number }) {
  const filled = Math.min(100, Math.max(0, window.usedPercent));
  const level = usageLevel(window.usedPercent);
  const reset = formatReset(window.resets, now);
  if (hasReset(window, now)) {
    return (
      <div className="usage-window">
        <div className="usage-row">
          <span>{window.label}</span>
          <span>–</span>
        </div>
        <span className="muted">{reset}</span>
      </div>
    );
  }
  return (
    <div className="usage-window">
      <div className="usage-row">
        <span>{window.label}</span>
        <span className={`usage-${level}`}>{formatPercent(window.usedPercent)} used</span>
      </div>
      <div
        className="usage-meter"
        role="meter"
        aria-label={`${AGENT_NAME[agent]}, ${window.label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={filled}
        aria-valuetext={`${formatPercent(window.usedPercent)} used`}
      >
        <div className={`usage-fill usage-fill-${level}`} style={{ width: `${filled}%` }} />
      </div>
      {reset && <span className="muted">{reset}</span>}
    </div>
  );
}
