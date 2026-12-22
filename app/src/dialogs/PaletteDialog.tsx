import { type KeyboardEvent, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { commands } from "../bindings";
import { StatusIcon } from "../shell/StatusIcon";
import { errorMessage } from "../state/errors";
import type { SessionTab } from "../state/model";
import { paletteItems } from "../state/palette";
import "./Dialog.css";
import "./PaletteDialog.css";

interface Props {
  sessions: SessionTab[];
  /** The session whose files are searched; none on the overview. */
  current: SessionTab | null;
  onSession: (id: string) => void;
  onFile: (path: string) => void;
  onClose: () => void;
}

const NO_FILES = { paths: [] as string[], truncated: false };

export function PaletteDialog({ sessions, current, onSession, onFile, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<typeof NO_FILES | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const ids = useId();
  const currentId = current?.id ?? null;

  // Kept across a development remount, which would otherwise find the focus already in this box.
  const previous = useRef<HTMLElement | null>(null);
  useEffect(() => {
    previous.current ??= document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => previous.current?.focus();
  }, []);

  useEffect(() => {
    if (currentId === null) return setFiles(NO_FILES);
    let live = true;
    commands.listFiles(currentId).then(
      (found) => live && setFiles(found),
      (caught: unknown) => live && setError(errorMessage(caught)),
    );
    return () => {
      live = false;
    };
  }, [currentId]);

  const candidates = useMemo(
    () => sessions.map((tab) => ({ id: tab.id, name: tab.name, branch: tab.branch, needsYou: tab.presentation.needsYou, tab })),
    [sessions],
  );
  const searched = useDeferredValue(query);
  const items = useMemo(() => paletteItems(searched, candidates, files?.paths ?? []), [searched, candidates, files]);
  const active = Math.min(selected, items.length - 1);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, items]);

  const choose = (index: number) => {
    // Enter can come before the list has caught up with the last key.
    const item = (searched === query ? items : paletteItems(query, candidates, files?.paths ?? []))[index];
    if (!item) return;
    onClose();
    if (item.type === "session") onSession(item.session.id);
    else onFile(item.path);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // Enter and the arrows belong to the input method while it is composing.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") onClose();
    else if (event.key === "Enter") choose(Math.max(active, 0));
    else if (event.key === "ArrowDown") setSelected(items.length ? (active + 1) % items.length : 0);
    else if (event.key === "ArrowUp") setSelected(items.length ? (active - 1 + items.length) % items.length : 0);
    else if (event.key !== "Tab") return;
    event.preventDefault();
  };

  let note = current ? `Type to find files in ${current.name}` : "Open a session to find its files";
  if (error) note = `Files could not be listed: ${error}`;
  else if (query.trim() && files === null) note = "Listing files…";
  else if (query.trim() && items.length === 0) note = "Nothing matches";
  else if (query.trim()) note = files?.truncated ? "This folder has too many files to search them all" : "";

  return (
    <div className="dialog-backdrop palette-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog palette" role="dialog" aria-modal="true" aria-label="Go to session or file" onKeyDown={onKeyDown}>
        <input
          ref={input}
          className="palette-input"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${ids}-list`}
          aria-activedescendant={active >= 0 ? `${ids}-${active}` : undefined}
          aria-label="Go to session or file"
          placeholder="Go to a session or file"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
        />
        <div ref={list} className="palette-list" id={`${ids}-list`} role="listbox" aria-label="Sessions and files">
          {items.map((item, index) => (
            <div
              key={item.type === "session" ? `session:${item.session.id}` : `file:${item.path}`}
              id={`${ids}-${index}`}
              role="option"
              aria-selected={index === active}
              className="palette-item"
              // Keeps the focus in the box, so the dialog still gets the keys.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
            >
              {item.type === "session" ? <SessionItem tab={item.session.tab} /> : <FileItem path={item.path} />}
            </div>
          ))}
        </div>
        {note && (
          <div className="palette-note" role={error ? "alert" : "status"}>
            {note}
          </div>
        )}
      </div>
    </div>
  );
}

function SessionItem({ tab }: { tab: SessionTab }) {
  return (
    <>
      <StatusIcon kind={tab.presentation.kind} />
      <span className="palette-name">{tab.name}</span>
      <span className="palette-detail mono">{tab.branch}</span>
      <span className="palette-status">{tab.presentation.label}</span>
    </>
  );
}

function FileItem({ path }: { path: string }) {
  const slash = path.lastIndexOf("/");
  return (
    <>
      <span className="palette-name mono">{path.slice(slash + 1)}</span>
      <span className="palette-detail mono" title={path}>
        {path.slice(0, Math.max(slash, 0))}
      </span>
    </>
  );
}
