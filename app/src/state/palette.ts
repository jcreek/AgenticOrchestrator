export interface PaletteSession {
  id: string;
  name: string;
  branch: string;
  needsYou: boolean;
}

export type PaletteItem<S> = { type: "session"; session: S } | { type: "file"; path: string };

const MAX_FILES = 50;

/** How well one word matches, higher being better: in the name, elsewhere in the path, or as scattered letters. */
function wordScore(word: string, text: string, nameStart: number): number | null {
  const inName = text.indexOf(word, nameStart);
  if (inName === nameStart) return 4000;
  if (inName > 0) return 3000;
  if (text.includes(word)) return 2000;
  let at = -1;
  let gaps = 0;
  for (const letter of word) {
    const next = text.indexOf(letter, at + 1);
    if (next < 0) return null;
    if (at >= 0) gaps += next - at - 1;
    at = next;
  }
  return 1000 - Math.min(gaps, 999);
}

/** Null unless every word of the query is in the text. Shorter texts win ties. */
export function matchScore(query: string, text: string): number | null {
  const lower = text.toLowerCase();
  const nameStart = lower.lastIndexOf("/") + 1;
  let total = -lower.length / 1000;
  for (const word of query.toLowerCase().split(/\s+/)) {
    if (!word) continue;
    const score = wordScore(word, lower, nameStart);
    if (score === null) return null;
    total += score;
  }
  return total;
}

/** Sessions, those needing you first, then the files that match. Files are listed only once something is typed. */
export function paletteItems<S extends PaletteSession>(query: string, sessions: S[], files: string[]): PaletteItem<S>[] {
  const ranked = <T>(entries: T[], text: (entry: T) => string) =>
    entries.flatMap((entry) => {
      const score = matchScore(query, text(entry));
      return score === null ? [] : [{ entry, score }];
    });
  // Sorting is stable, so an empty query keeps the order of the tabs.
  const typed = query.trim() !== "";
  const foundSessions = ranked(sessions, (session) => `${session.branch} /${session.name}`).sort(
    (a, b) => Number(b.entry.needsYou) - Number(a.entry.needsYou) || (typed ? b.score - a.score : 0),
  );
  const foundFiles = typed ? ranked(files, (path) => path).sort((a, b) => b.score - a.score).slice(0, MAX_FILES) : [];
  return [
    ...foundSessions.map(({ entry }) => ({ type: "session" as const, session: entry })),
    ...foundFiles.map(({ entry }) => ({ type: "file" as const, path: entry })),
  ];
}
