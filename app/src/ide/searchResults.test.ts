import { expect, it } from "vitest";
import { byFile, resultSummary } from "./searchResults";

const match = (path: string, line: number) => ({ path, line, before: "", matched: "x", after: "" });

it("groups lines under their file", () => {
  const files = byFile([match("a.ts", 1), match("a.ts", 9), match("b.ts", 2)]);
  expect(files.map((file) => [file.path, file.matches.map((m) => m.line)])).toEqual([["a.ts", [1, 9]], ["b.ts", [2]]]);
});

it("says how much was found, and when there is more", () => {
  expect(resultSummary([], false)).toBe("No results");
  expect(resultSummary([match("a", 1)], false)).toBe("1 line in 1 file");
  expect(resultSummary([match("a", 1), match("b", 1)], true)).toBe("First 2 lines in 2 files. Search for something longer to see the rest.");
});
