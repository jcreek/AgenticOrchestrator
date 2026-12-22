import { describe, expect, it } from "vitest";
import { matchScore, paletteItems } from "./palette";

const session = (id: string, needsYou = false, branch = "main") => ({ id, name: id, branch, needsYou });
const labels = (query: string, sessions: ReturnType<typeof session>[], files: string[] = []) =>
  paletteItems(query, sessions, files).map((item) => (item.type === "session" ? item.session.id : item.path));

describe("paletteItems", () => {
  it("lists sessions needing you first, then tab order, and no files, before anything is typed", () => {
    expect(labels("", [session("alpha"), session("beta"), session("gamma", true)], ["a.ts"])).toEqual(["gamma", "alpha", "beta"]);
  });

  it("matches sessions by name or branch", () => {
    const sessions = [session("alpha"), session("beta", false, "fix/login"), session("login")];
    expect(labels("login", sessions)).toEqual(["login", "beta"]);
  });

  it("puts matches in a file's name before matches in its folders", () => {
    const files = ["status/readme.md", "src/my_status.rs", "src/status.rs", "src/stack_utils.ts", "other.ts"];
    expect(labels("status", [], files)).toEqual(["src/status.rs", "src/my_status.rs", "status/readme.md", "src/stack_utils.ts"].slice(0, 3));
  });

  it("finds scattered letters, and needs every word", () => {
    expect(labels("trmmgr", [], ["src/terminal_manager.rs", "src/term.rs"])).toEqual(["src/terminal_manager.rs"]);
    expect(labels("core git", [], ["crates/core/src/git.rs", "app/src/git.ts"])).toEqual(["crates/core/src/git.rs"]);
  });

  it("lists at most 50 files", () => {
    expect(labels("a", [], Array.from({ length: 80 }, (_, n) => `a${n}`))).toHaveLength(50);
  });
});

it("ignores case and prefers the shorter of two equal matches", () => {
  expect(matchScore("README", "readme.md")).toBeGreaterThan(matchScore("readme", "readme.old.md")!);
  expect(matchScore("zz", "readme.md")).toBeNull();
});
