import { describe, expect, it } from "vitest";
import { lineLabel, linesFor, locate, type Note, relocated } from "./reviewNotes";

const note: Note = {
  id: 1, path: "a.ts", oldPath: "a.ts", base: null, side: "new", startLine: 2, endLine: 3, code: "b\nc", comment: "why?", stale: false,
};

describe("linesFor", () => {
  const selection = (startLineNumber: number, endLineNumber: number, endColumn: number) => ({ startLineNumber, endLineNumber, endColumn });

  it("takes the selected lines when the line is one of them", () => {
    expect(linesFor(4, selection(3, 5, 2))).toEqual({ startLine: 3, endLine: 5 });
  });

  it("leaves out a last line the selection only touches", () => {
    expect(linesFor(4, selection(3, 5, 1))).toEqual({ startLine: 3, endLine: 4 });
    expect(linesFor(5, selection(3, 5, 1))).toEqual({ startLine: 5, endLine: 5 });
  });

  it("takes one line when nothing around it is selected", () => {
    expect(linesFor(9, selection(3, 5, 2))).toEqual({ startLine: 9, endLine: 9 });
    expect(linesFor(9, null)).toEqual({ startLine: 9, endLine: 9 });
  });
});

describe("locate", () => {
  it("finds code that has not moved, whatever the line endings", () => {
    expect(locate(note, "a\r\nb\r\nc\r\n")).toEqual({ startLine: 2, endLine: 3 });
  });

  it("follows code that moved", () => {
    expect(locate(note, "x\ny\na\nb\nc\n")).toEqual({ startLine: 4, endLine: 5 });
  });

  it("gives up on code that changed, went, or could be in several places", () => {
    expect(locate(note, "a\nb\nchanged\n")).toBeNull();
    expect(locate(note, null)).toBeNull();
    expect(locate(note, "b\nc\nb\nc\n")).toBeNull();
    expect(locate({ startLine: 9, endLine: 9, code: "" }, "a\n\nb")).toBeNull();
  });
});

describe("relocated", () => {
  it("returns the same note when nothing changed", () => {
    expect(relocated(note, "a\nb\nc")).toBe(note);
    const stale = { ...note, stale: true };
    expect(relocated(stale, "gone")).toBe(stale);
  });

  it("marks a note stale, and clears that when its code comes back", () => {
    const stale = relocated(note, "gone");
    expect(stale.stale).toBe(true);
    expect(relocated(stale, "b\nc")).toEqual({ ...note, startLine: 1, endLine: 2 });
  });
});

it("labels lines and the side they are on", () => {
  expect(lineLabel(note)).toBe("lines 2–3");
  expect(lineLabel({ startLine: 7, endLine: 7, side: "old" })).toBe("old line 7");
});
