import type { ReviewSide } from "../bindings";

/** Lines of one version of a file, as chosen in a diff. */
export interface NoteTarget {
  path: string;
  /** The path to read the old version from; differs from `path` for a renamed file. */
  oldPath: string;
  /** The branch the diff was against, or null for the last commit. */
  base: string | null;
  side: ReviewSide;
  startLine: number;
  endLine: number;
  code: string;
}

export interface Note extends NoteTarget {
  id: number;
  comment: string;
  /** The code is no longer in the file, so the line numbers are only where it was. */
  stale: boolean;
}

export interface LineRange {
  startLine: number;
  endLine: number;
}

interface SelectionLike {
  startLineNumber: number;
  endLineNumber: number;
  endColumn: number;
}

export const linesOf = (text: string): string[] => text.split(/\r\n|\r|\n/);

/** The selected lines when `line` is among them, otherwise that line alone. */
export function linesFor(line: number, selection: SelectionLike | null): LineRange {
  if (selection && selection.endLineNumber > selection.startLineNumber) {
    // A selection made by whole lines ends before the first character of the next one.
    const endLine = selection.endColumn === 1 ? selection.endLineNumber - 1 : selection.endLineNumber;
    if (line >= selection.startLineNumber && line <= endLine) return { startLine: selection.startLineNumber, endLine };
  }
  return { startLine: line, endLine: line };
}

/**
 * Where a note's code is now: where it was, or the only other place it appears. Null when it is
 * gone, or appears in several places so that none can be picked.
 */
export function locate(note: Pick<NoteTarget, "startLine" | "endLine" | "code">, text: string | null): LineRange | null {
  if (text === null) return null;
  const code = linesOf(note.code);
  const lines = linesOf(text);
  const matches = (start: number) => code.every((line, offset) => lines[start + offset] === line);
  if (matches(note.startLine - 1)) return { startLine: note.startLine, endLine: note.endLine };
  // Blank lines are everywhere, so finding them again says nothing.
  if (code.every((line) => line.trim() === "")) return null;
  let found: number | null = null;
  for (let start = 0; start + code.length <= lines.length; start++) {
    if (!matches(start)) continue;
    if (found !== null) return null;
    found = start;
  }
  return found === null ? null : { startLine: found + 1, endLine: found + code.length };
}

/** The note moved to where its code is now, or marked stale; the same object when nothing changed. */
export function relocated(note: Note, text: string | null): Note {
  const range = locate(note, text);
  if (!range) return note.stale ? note : { ...note, stale: true };
  if (!note.stale && range.startLine === note.startLine) return note;
  return { ...note, ...range, stale: false };
}

export function lineLabel({ startLine, endLine, side }: Pick<NoteTarget, "startLine" | "endLine" | "side">): string {
  const lines = startLine === endLine ? `line ${startLine}` : `lines ${startLine}–${endLine}`;
  return side === "old" ? `old ${lines}` : lines;
}
