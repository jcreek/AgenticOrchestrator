import type { TextMatch } from "../bindings";

export interface FileMatches {
  path: string;
  matches: TextMatch[];
}

/** Groups matches, which arrive sorted by path, under their files. */
export function byFile(matches: TextMatch[]): FileMatches[] {
  const files: FileMatches[] = [];
  for (const match of matches) {
    const last = files[files.length - 1];
    if (last?.path === match.path) last.matches.push(match);
    else files.push({ path: match.path, matches: [match] });
  }
  return files;
}

export function resultSummary(matches: TextMatch[], truncated: boolean): string {
  if (matches.length === 0) return "No results";
  const files = byFile(matches).length;
  const lines = `${matches.length} ${matches.length === 1 ? "line" : "lines"} in ${files} ${files === 1 ? "file" : "files"}`;
  return truncated ? `First ${lines}. Search for something longer to see the rest.` : lines;
}
