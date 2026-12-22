import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { type AppError, commands } from "../bindings";
import { useSettings } from "../state/settings";
import { DiffView } from "./DiffView";
import { type EditTarget, EditView } from "./EditView";
import { toAppError } from "./errors";
import { useMonaco } from "./hooks";
import { ImageView } from "./ImageView";
import { Message } from "./parts";
import { previewKind } from "./preview";
import type { Marker } from "./diffNotes";
import type { NoteTarget } from "./reviewNotes";
import type { ChangeRow } from "./status";
import type { ReviewNotes } from "./useReviewNotes";

/** `preview` shows the file being edited as a page or picture. */
export type ViewMode = "diff" | "edit" | "preview";

export interface OpenFile {
  path: string;
  view: ViewMode;
  /** Lines to scroll to in the diff. */
  reveal?: Marker;
  /** Where to go in the editor. A new object goes there again. */
  target?: EditTarget;
}

export function EditorPanel({ workspaceId, open, row, base, visible, review, footer, onView, onOpenFile, onDirty, onSaved }: {
  workspaceId: string;
  open: OpenFile | null;
  /** The open file's row in the current changes list, if it has changes. */
  row: ChangeRow | null;
  base: string | null;
  visible: boolean;
  review: ReviewNotes;
  footer: ReactNode;
  onView: (view: ViewMode) => void;
  onOpenFile: (path: string) => void;
  onDirty: (dirty: boolean) => void;
  onSaved: () => void;
}) {
  const { monaco, failed } = useMonaco(visible && open !== null && previewKind(open.path) !== "image");
  const { settings, update } = useSettings();
  const { diffLayout } = settings;
  const [dirty, setDirty] = useState(false);
  const [vscodeError, setVscodeError] = useState<AppError | null>(null);
  const cursorLine = useRef<number | null>(null);

  const reportDirty = useCallback(
    (value: boolean) => {
      setDirty(value);
      onDirty(value);
    },
    [onDirty],
  );

  const onCursorLine = useCallback((line: number) => {
    cursorLine.current = line;
  }, []);

  const openInVscode = useCallback(() => {
    if (!open) return;
    setVscodeError(null);
    const line = open.view === "edit" ? cursorLine.current : null;
    commands.openInVscode(workspaceId, open.path, line).catch((caught: unknown) => setVscodeError(toAppError(caught)));
  }, [workspaceId, open]);

  const path = open?.path;
  const { notes, draft, start } = review;
  const markers = useMemo(() => {
    const here = (note: NoteTarget) => note.path === path && (note.side === "new" || note.base === base);
    return [...notes.filter((note) => !note.stale), ...(draft ? [draft] : [])].filter(here);
  }, [notes, draft, path, base]);

  if (!open) {
    return (
      <div className="ide-main">
        <div className="ide-head" />
        <div className="ide-body">
          <Message title="No file selected" detail="Pick a changed file or browse Files." />
        </div>
        {footer}
      </div>
    );
  }

  const deleted = row?.kind === "deleted";
  let label = "Editing";
  const kind = previewKind(open.path);
  const image = kind === "image";
  if (image) label = "Image";
  else if (open.view === "preview") label = "Preview";
  else if (open.view === "diff") label = base ? `Diff against ${base}` : "Diff against HEAD";

  let body;
  if (image && deleted) body = <Message title="Deleted image" />;
  else if (image) body = <ImageView key={open.path} workspaceId={workspaceId} path={open.path} visible={visible} onOpenInVscode={openInVscode} />;
  else if (failed) body = <Message alert title="The editor failed to load" detail={failed} />;
  else if (!monaco) body = <Message title="Loading editor…" />;
  else if (open.view === "diff")
    body = (
      <DiffView
        key={`${open.path}\n${base ?? ""}`}
        m={monaco}
        workspaceId={workspaceId}
        path={open.path}
        originalPath={row?.originalPath ?? null}
        deleted={deleted}
        base={base}
        revision={row ? `${row.kind}:${row.added}:${row.removed}:${row.staged}:${row.unstaged}` : "clean"}
        visible={visible}
        markers={markers}
        reveal={open.reveal ?? null}
        onPickLines={(lines) => start({ ...lines, path: open.path, oldPath: row?.originalPath ?? open.path, base })}
        onOpenInVscode={openInVscode}
      />
    );
  else
    body = (
      <EditView
        key={open.path}
        m={monaco}
        workspaceId={workspaceId}
        path={open.path}
        visible={visible}
        target={open.target ?? null}
        preview={open.view === "preview" ? kind : null}
        onOpenFile={onOpenFile}
        onDirty={reportDirty}
        onCursorLine={onCursorLine}
        onSaved={onSaved}
        onOpenInVscode={openInVscode}
      />
    );

  return (
    <div className="ide-main">
      <div className="ide-head">
        <span className="ide-file-path" title={open.path}>
          <bdi>{open.path}</bdi>
        </span>
        {open.view !== "diff" && dirty && (
          <span className="ide-dirty" role="img" aria-label="Unsaved changes" title="Unsaved changes">
            ●
          </span>
        )}
        <span className="ide-muted ide-nowrap">{label}</span>
        <span className="ide-spacer" />
        {vscodeError && (
          <span className="ide-head-error" role="alert" title={vscodeError.message}>
            {vscodeError.message}
          </span>
        )}
        {open.view === "diff" && !image && (
          <div role="group" aria-label="Diff view" className="ide-segmented">
            <button type="button" aria-pressed={diffLayout === "sideBySide"} onClick={() => update({ diffLayout: "sideBySide" })}>
              Side by side
            </button>
            <button type="button" aria-pressed={diffLayout === "inline"} onClick={() => update({ diffLayout: "inline" })}>
              Inline
            </button>
          </div>
        )}
        {kind && !image && open.view !== "preview" && !deleted && (
          <button type="button" className="ide-button" onClick={() => onView("preview")}>
            Preview
          </button>
        )}
        {image ? null : open.view !== "edit" ? (
          <button type="button" className="ide-button" disabled={deleted} title={deleted ? "Deleted files cannot be edited" : undefined} onClick={() => onView("edit")}>
            Edit file
          </button>
        ) : null}
        {!image && open.view !== "diff" && (
          <button type="button" className="ide-button" onClick={() => onView("diff")}>
            View diff
          </button>
        )}
        <button type="button" className="ide-button" disabled={deleted} onClick={openInVscode}>
          Open in VS Code
        </button>
      </div>
      <div className="ide-body">{body}</div>
      {footer}
    </div>
  );
}
