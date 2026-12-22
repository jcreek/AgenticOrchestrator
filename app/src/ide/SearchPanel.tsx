import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { type AppError, commands, type TextMatch, type TextResults } from "../bindings";
import { toAppError } from "./errors";
import { byFile, resultSummary } from "./searchResults";

const TYPING_PAUSE_MS = 200;

export function SearchPanel({ workspaceId, active, onOpen }: {
  workspaceId: string;
  active: boolean;
  onOpen: (path: string, line: number) => void;
}) {
  const [text, setText] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const [again, setAgain] = useState(0);
  const [results, setResults] = useState<TextResults | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [selected, setSelected] = useState<TextMatch | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active) input.current?.select();
  }, [active]);

  useEffect(() => {
    let live = true;
    const search = async () => {
      try {
        const found = await commands.searchText(workspaceId, { text, matchCase, regex });
        if (!live) return;
        setResults(text ? found : null);
        setError(null);
      } catch (caught) {
        if (!live) return;
        setResults(null);
        setError(toAppError(caught));
      }
      setSelected(null);
    };
    // An empty search is sent too: it stops one still running for the text just cleared.
    const timer = setTimeout(() => void search(), TYPING_PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [workspaceId, text, matchCase, regex, again]);

  const files = useMemo(() => byFile(results?.matches ?? []), [results]);

  const onListKey = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(".ide-match") ?? [])];
    const next = rows.indexOf(document.activeElement as HTMLElement) + step;
    if (next < 0) input.current?.focus();
    else rows[next]?.focus();
  };

  return (
    <div className="ide-search" onKeyDown={onListKey}>
      <div className="ide-search-box">
        <input
          ref={input}
          aria-label="Search in files"
          placeholder="Search in files"
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && !event.nativeEvent.isComposing && setAgain((n) => n + 1)}
        />
        <div role="group" aria-label="Search options" className="ide-segmented">
          <button type="button" aria-label="Match case" title="Match case" aria-pressed={matchCase} onClick={() => setMatchCase(!matchCase)}>
            Aa
          </button>
          <button type="button" aria-label="Regular expression" title="Regular expression" aria-pressed={regex} onClick={() => setRegex(!regex)}>
            .*
          </button>
        </div>
      </div>
      {error ? (
        <div className="ide-search-note ide-search-error" role="alert">
          {error.message}
        </div>
      ) : (
        <div className="ide-search-note" role="status">
          {results ? resultSummary(results.matches, results.truncated) : "Files ignored by git are left out."}
        </div>
      )}
      <div ref={list} className="ide-matches">
        {files.map((file) => (
          <section key={file.path} aria-label={file.path}>
            <div className="ide-match-file" title={file.path}>
              <bdi>{file.path}</bdi>
            </div>
            {file.matches.map((match) => (
              <button
                key={match.line}
                type="button"
                className="ide-match"
                aria-current={match === selected || undefined}
                onClick={() => {
                  setSelected(match);
                  onOpen(match.path, match.line);
                }}
              >
                <span className="ide-match-line">{match.line}</span>
                <span className="ide-match-text">
                  {match.before}
                  <mark>{match.matched}</mark>
                  {match.after}
                </span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
