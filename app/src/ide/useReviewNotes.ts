import { useCallback, useEffect, useRef, useState } from "react";
import { commands } from "../bindings";
import { toAppError } from "./errors";
import { type Note, type NoteTarget, relocated } from "./reviewNotes";

/** The version of the file a note is about, or null if it cannot be read as text any more. */
function versionOf(workspaceId: string, note: NoteTarget): Promise<string | null> {
  if (note.side === "new") return commands.readFile(workspaceId, note.path).then((file) => file.text, () => null);
  const old = note.base ? commands.gitFileAtMergeBase(workspaceId, note.oldPath, note.base) : commands.gitFileAtHead(workspaceId, note.oldPath);
  return old.catch(() => null);
}

export interface SendResult {
  ok: boolean;
  text: string;
}

/** The session's unsent review notes. `changed` is a value that differs whenever the files may have. */
export function useReviewNotes(workspaceId: string, visible: boolean, changed: unknown) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState<NoteTarget | null>(null);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  const nextId = useRef(1);
  const notesRef = useRef(notes);
  notesRef.current = notes;

  const recheck = useCallback(async () => {
    const versions = new Map<string, Promise<string | null>>();
    const checked = await Promise.all(
      notesRef.current.map(async (note) => {
        const key = JSON.stringify([note.side, note.side === "new" ? note.path : note.oldPath, note.base]);
        const version = versions.get(key) ?? versionOf(workspaceId, note);
        versions.set(key, version);
        return relocated(note, await version);
      }),
    );
    const byId = new Map(checked.map((note) => [note.id, note]));
    // Only positions come from the check: a comment may have been edited, or a note removed, meanwhile.
    const merge = (note: Note): Note => {
      const found = byId.get(note.id);
      return found ? { ...note, startLine: found.startLine, endLine: found.endLine, stale: found.stale } : note;
    };
    setNotes((current) => current.map(merge));
    return checked;
  }, [workspaceId]);

  const any = notes.length > 0;
  useEffect(() => {
    if (visible && any) void recheck();
  }, [visible, any, changed, recheck]);

  const start = useCallback((target: NoteTarget) => {
    setResult(null);
    setDraft(target);
  }, []);

  const add = (comment: string) => {
    if (!draft) return;
    setNotes((current) => [...current, { ...draft, id: nextId.current++, comment, stale: false }]);
    setDraft(null);
  };

  const send = async () => {
    setSending(true);
    setResult(null);
    try {
      const sent = await recheck();
      await commands.sendReviewNotes(
        workspaceId,
        sent.map(({ path, side, startLine, endLine, code, comment }) => ({ path, side, startLine, endLine, code, comment })),
      );
      const ids = new Set(sent.map((note) => note.id));
      setNotes((current) => current.filter((note) => !ids.has(note.id)));
      setResult({ ok: true, text: "Pasted into the agent's prompt. Check it in the terminal, then press Enter." });
    } catch (caught) {
      setResult({ ok: false, text: `Not sent: ${toAppError(caught).message}.` });
    } finally {
      setSending(false);
    }
  };

  return {
    notes,
    draft,
    sending,
    result,
    start,
    add,
    send,
    cancel: () => setDraft(null),
    remove: (id: number) => setNotes((current) => current.filter((note) => note.id !== id)),
    dismiss: () => setResult(null),
  };
}

export type ReviewNotes = ReturnType<typeof useReviewNotes>;
