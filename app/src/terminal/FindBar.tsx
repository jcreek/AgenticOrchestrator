import type { ISearchOptions, SearchAddon } from "@xterm/addon-search";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { cssColorToHex } from "../ide/view";
import { terminalFind } from "../state/shortcuts";

function options(): ISearchOptions {
  const style = getComputedStyle(document.documentElement);
  // The addon takes #rrggbb only.
  const color = (name: string) => cssColorToHex(style.getPropertyValue(name)).slice(0, 7);
  return {
    decorations: {
      matchBorder: color("--color-text-muted"),
      matchOverviewRuler: color("--color-text-muted"),
      activeMatchBackground: color("--color-selected"),
      activeMatchBorder: color("--color-accent"),
      activeMatchColorOverviewRuler: color("--color-accent"),
    },
  };
}

/** Finds text in a terminal's scrollback. A new `focusKey` puts the cursor back in the box. */
export function FindBar({ search, focusKey, onClose }: { search: SearchAddon; focusKey: number; onClose: () => void }) {
  const [text, setText] = useState("");
  const [results, setResults] = useState({ resultIndex: -1, resultCount: 0 });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.select(), [focusKey]);
  useEffect(() => {
    const listener = search.onDidChangeResults(setResults);
    return () => {
      listener.dispose();
      search.clearDecorations();
    };
  }, [search]);

  const change = (value: string) => {
    setText(value);
    if (value) search.findPrevious(value, { ...options(), incremental: true });
    else {
      search.clearDecorations();
      setResults({ resultIndex: -1, resultCount: 0 });
    }
  };
  const step = (back: boolean) => {
    if (!text) return;
    if (back) search.findPrevious(text, options());
    else search.findNext(text, options());
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
    else if (event.key === "Enter") step(!event.shiftKey);
    else if (terminalFind(event)) input.current?.select();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  let count = "";
  if (text) count = results.resultCount === 0 ? "No results" : `${results.resultIndex + 1} of ${results.resultCount}`;
  return (
    <div className="term-find" role="search" aria-label="Find in terminal" onKeyDown={onKeyDown}>
      <input
        ref={input}
        aria-label="Find in terminal"
        placeholder="Find"
        spellCheck={false}
        value={text}
        onChange={(event) => change(event.target.value)}
      />
      <span className="term-find-count" role="status">
        {count}
      </span>
      <FindButton label="Previous match (Enter)" path="M2 8l4-4 4 4" onClick={() => step(true)} />
      <FindButton label="Next match (Shift+Enter)" path="M2 4l4 4 4-4" onClick={() => step(false)} />
      <FindButton label="Close (Esc)" path="M2 2l8 8M10 2l-8 8" onClick={onClose} />
    </div>
  );
}

function FindButton({ label, path, onClick }: { label: string; path: string; onClick: () => void }) {
  return (
    <button type="button" className="term-tab-add" aria-label={label} title={label} onClick={onClick}>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
  );
}
