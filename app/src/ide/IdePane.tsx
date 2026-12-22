import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { ChangesView } from "./ChangesView";
import { EditorPanel, type OpenFile, type ViewMode } from "./EditorPanel";
import { FileTree } from "./FileTree";
import { SearchPanel } from "./SearchPanel";
import { useVisible } from "./hooks";
import { previewKind } from "./preview";
import { type ChangeRow, formatCounts, rowFor, totals } from "./status";
import { ReviewPanel } from "./ReviewPanel";
import { useChanges } from "./useChanges";
import { useReviewNotes } from "./useReviewNotes";
import "./ide.css";

export interface IdePaneProps {
  workspaceId: string;
  onDirtyChange?: (dirty: boolean) => void;
  /** Receives how many review notes have not been sent. */
  onUnsentNotes?: (count: number) => void;
  /** A file to open; each new object opens its file once. */
  request?: FileRequest | null;
}

export interface FileRequest {
  workspaceId: string;
  path: string;
}

const TABS = ["changes", "files", "search"] as const;
type Tab = (typeof TABS)[number];

/** Pictures open as pictures, including an SVG, whose text is one button away. */
const firstView = (path: string, view: ViewMode): ViewMode => (previewKind(path) === "svg" ? "preview" : view);

export function IdePane({ workspaceId, onDirtyChange, onUnsentNotes, request = null }: IdePaneProps) {
  const dirtyChange = useRef(onDirtyChange);
  dirtyChange.current = onDirtyChange;
  const rootRef = useRef<HTMLElement>(null);
  const visible = useVisible(rootRef);
  const changes = useChanges(workspaceId, visible);
  const review = useReviewNotes(workspaceId, visible, changes.rows);
  const [tab, setTab] = useState<Tab>("changes");
  const [open, setOpen] = useState<OpenFile | null>(null);
  const [treeSignal, setTreeSignal] = useState(0);
  const dirty = useRef(false);
  const ids = useId();

  const unsentNotes = useRef(onUnsentNotes);
  unsentNotes.current = onUnsentNotes;
  const unsent = review.notes.length + (review.draft ? 1 : 0);
  useEffect(() => unsentNotes.current?.(unsent), [unsent]);

  const openFile = (path: string, view: ViewMode, { reveal, target }: Pick<OpenFile, "reveal" | "target"> = {}) => {
    if (open?.path === path && open.view === view) {
      if (reveal || target) setOpen({ path, view, reveal, target });
      return;
    }
    // The preview shows the edits, so going between it and the editor loses nothing.
    const sameEditor = open?.path === path && open.view !== "diff" && view !== "diff";
    if (dirty.current && !sameEditor && !window.confirm("Discard unsaved changes?")) return;
    setOpen({ path, view, reveal, target });
  };

  const requested = useRef<FileRequest | null>(null);
  useEffect(() => {
    if (!request || requested.current === request) return;
    requested.current = request;
    openFile(request.path, firstView(request.path, "edit"), { target: { line: null, focus: true } });
  });

  const firstRow = changes.rows[0];
  useEffect(() => {
    if (!open && firstRow) setOpen({ path: firstRow.path, view: firstRow.kind === "deleted" ? "diff" : firstView(firstRow.path, "diff") });
  }, [open, firstRow]);

  const onDirty = useCallback((value: boolean) => {
    dirty.current = value;
    dirtyChange.current?.(value);
  }, []);

  const onSelectChange = (row: ChangeRow) => {
    if (open?.path === row.path) return;
    openFile(row.path, row.kind === "deleted" ? "diff" : firstView(row.path, "diff"));
  };

  const onTabKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : TABS.length - 1;
    const next = TABS[(TABS.indexOf(tab) + step) % TABS.length];
    setTab(next);
    document.getElementById(`${ids}-${next}-tab`)?.focus();
  };

  const { refresh } = changes;
  const onSaved = useCallback(() => void refresh(), [refresh]);
  const row = rowFor(changes.rows, open?.path ?? null);
  const { added, removed } = totals(changes.rows);
  const showTotals = tab === "changes" && changes.mode === "uncommitted" && (added > 0 || removed > 0);

  return (
    <section ref={rootRef} aria-label="IDE" className="ide" data-workspace-id={workspaceId}>
      <div className="ide-sidebar">
        <div className="ide-head ide-tabs-head">
          <div role="tablist" aria-label="Sidebar" className="ide-tabs">
            <TabButton id={ids} tab="changes" current={tab} onSelect={setTab} onKeyDown={onTabKey}>
              {changes.loaded ? `Changes ${changes.rows.length}` : "Changes"}
            </TabButton>
            <TabButton id={ids} tab="files" current={tab} onSelect={setTab} onKeyDown={onTabKey}>
              Files
            </TabButton>
            <TabButton id={ids} tab="search" current={tab} onSelect={setTab} onKeyDown={onTabKey}>
              Search
            </TabButton>
          </div>
          <span className="ide-spacer" />
          {showTotals && (
            <span className="ide-totals">
              <span className="ide-added">{formatCounts(added, 0)}</span> <span className="ide-removed">{formatCounts(0, removed)}</span>
            </span>
          )}
          {tab === "files" && (
            <button type="button" className="ide-icon-button" aria-label="Refresh files" title="Refresh" onClick={() => setTreeSignal((n) => n + 1)}>
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 6a4 4 0 1 1-1.2-2.85M10 1.5v2.5H7.5" />
              </svg>
            </button>
          )}
        </div>
        <div role="tabpanel" id={`${ids}-changes-panel`} aria-labelledby={`${ids}-changes-tab`} className="ide-panel" hidden={tab !== "changes"}>
          <ChangesView workspaceId={workspaceId} changes={changes} selectedPath={open?.path ?? null} onSelect={onSelectChange} />
        </div>
        <div role="tabpanel" id={`${ids}-files-panel`} aria-labelledby={`${ids}-files-tab`} className="ide-panel" hidden={tab !== "files"}>
          <FileTree
            workspaceId={workspaceId}
            active={visible && tab === "files"}
            refreshSignal={treeSignal}
            selectedPath={open?.path ?? null}
            onOpen={(path) => openFile(path, firstView(path, "edit"))}
          />
        </div>
        <div role="tabpanel" id={`${ids}-search-panel`} aria-labelledby={`${ids}-search-tab`} className="ide-panel" hidden={tab !== "search"}>
          <SearchPanel
            workspaceId={workspaceId}
            active={visible && tab === "search"}
            onOpen={(path, line) => openFile(path, "edit", { target: { line, focus: false } })}
          />
        </div>
      </div>
      <EditorPanel
        workspaceId={workspaceId}
        open={open}
        row={row}
        base={changes.mode === "branch" ? changes.base : null}
        visible={visible}
        review={review}
        footer={<ReviewPanel review={review} onOpen={({ path, side, startLine, endLine }) => openFile(path, "diff", { reveal: { side, startLine, endLine } })} />}
        onOpenFile={(path) => openFile(path, firstView(path, previewKind(path) === "markdown" ? "preview" : "edit"))}
        onView={(view) => open && openFile(open.path, view)}
        onDirty={onDirty}
        onSaved={onSaved}
      />
    </section>
  );
}

function TabButton({ id, tab, current, onSelect, onKeyDown, children }: {
  id: string;
  tab: Tab;
  current: Tab;
  onSelect: (tab: Tab) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  children: string;
}) {
  const selected = tab === current;
  return (
    <button
      type="button"
      role="tab"
      id={`${id}-${tab}-tab`}
      aria-selected={selected}
      aria-controls={`${id}-${tab}-panel`}
      tabIndex={selected ? 0 : -1}
      className="ide-tab"
      onClick={() => onSelect(tab)}
      onKeyDown={onKeyDown}
    >
      {children}
    </button>
  );
}
