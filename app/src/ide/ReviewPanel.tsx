import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { shortcutHints, submitShortcut } from "../state/shortcuts";
import { lineLabel, type Note, type NoteTarget } from "./reviewNotes";
import type { ReviewNotes } from "./useReviewNotes";

/** The note being written and the session's unsent notes, below the editor. */
export function ReviewPanel({ review, onOpen }: { review: ReviewNotes; onOpen: (note: Note) => void }) {
  const { notes, draft, sending, result } = review;
  if (!draft && notes.length === 0 && !result) return null;
  return (
    <section className="ide-review" aria-label="Review notes">
      {draft && (
        <Composer
          key={`${draft.path}:${draft.side}:${draft.startLine}:${draft.endLine}`}
          target={draft}
          onAdd={review.add}
          onCancel={review.cancel}
        />
      )}
      {notes.length > 0 && (
        <ul className="ide-review-list" aria-label="Unsent notes">
          {notes.map((note) => (
            <li key={note.id} className="ide-review-note">
              <button type="button" className="ide-review-place" title={note.code} onClick={() => onOpen(note)}>
                {note.path}, {lineLabel(note)}
              </button>
              {note.stale && (
                <span className="ide-review-stale" title="The code this note is about has changed since you wrote it">
                  Code changed
                </span>
              )}
              <span className="ide-review-comment">{note.comment}</span>
              <button type="button" className="ide-button" aria-label={`Delete note on ${note.path}, ${lineLabel(note)}`} onClick={() => review.remove(note.id)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {(notes.length > 0 || result) && (
        <div className="ide-review-foot">
          <span className={result && !result.ok ? "ide-review-result ide-inline-error" : "ide-review-result"} role={result ? (result.ok ? "status" : "alert") : undefined}>
            {result?.text ?? `${notes.length} unsent ${notes.length === 1 ? "note" : "notes"}`}
          </span>
          {notes.length > 0 ? (
            <button type="button" className="ide-action ide-action--primary" disabled={sending || draft !== null} title={draft ? "Add or cancel the note you are writing first" : undefined} onClick={() => void review.send()}>
              {sending ? "Sending…" : "Send to agent"}
            </button>
          ) : (
            <button type="button" className="ide-button" onClick={review.dismiss}>
              Dismiss
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Composer({ target, onAdd, onCancel }: { target: NoteTarget; onAdd: (comment: string) => void; onCancel: () => void }) {
  const [comment, setComment] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const label = `Note on ${target.path}, ${lineLabel(target)}`;
  useEffect(() => input.current?.focus(), []);

  const add = () => {
    if (comment.trim()) onAdd(comment.trim());
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (submitShortcut(event)) {
      event.preventDefault();
      add();
    } else if (event.key === "Escape" && !comment.trim()) {
      event.preventDefault();
      onCancel();
    }
  };
  return (
    <div className="ide-review-composer">
      <span className="ide-review-target">{label}</span>
      <textarea
        ref={input}
        className="ide-commit-message"
        aria-label={label}
        placeholder={shortcutHints("What should the agent change? (Ctrl+Enter to add)")}
        rows={2}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="ide-commit-row">
        <button type="button" className="ide-action" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="ide-action ide-action--primary" disabled={!comment.trim()} onClick={add}>
          Add note
        </button>
      </div>
    </div>
  );
}
