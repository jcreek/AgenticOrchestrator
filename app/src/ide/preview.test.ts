import { describe, expect, it } from "vitest";
import { headingSlug, linkTarget, previewKind, svgUrl } from "./preview";

it("knows what can be previewed", () => {
  expect(previewKind("docs/README.MD")).toBe("markdown");
  expect(previewKind("a/logo.svg")).toBe("svg");
  expect(previewKind("shot.final.jpeg")).toBe("image");
  expect(previewKind("png")).toBeNull();
  expect(previewKind("a.png/notes.txt")).toBeNull();
});

describe("linkTarget", () => {
  const file = (path: string) => ({ type: "file", path });

  it("resolves paths from the document's folder, or from the workspace for a leading slash", () => {
    expect(linkTarget("docs/a.md", "b.md#part")).toEqual(file("docs/b.md"));
    expect(linkTarget("docs/a.md", "../img/my%20shot.png?raw=1")).toEqual(file("img/my shot.png"));
    expect(linkTarget("docs/a.md", "/README.md")).toEqual(file("README.md"));
  });

  it("goes nowhere outside the workspace or to other kinds of address", () => {
    for (const href of ["../../secret.txt", "file:///etc/passwd", "javascript:alert(1)", "//evil.example/x", "..\\x", "%E0%A4%A", ""]) {
      expect(linkTarget("docs/a.md", href)).toBeNull();
    }
  });

  it("knows web addresses and headings", () => {
    expect(linkTarget("a.md", "https://example.com/x")).toEqual({ type: "web", url: "https://example.com/x" });
    expect(linkTarget("a.md", "#getting-started")).toEqual({ type: "heading", slug: "getting-started" });
  });
});

it("names headings as GitHub does", () => {
  expect(headingSlug("What's new in 0.8?")).toBe("whats-new-in-08");
});

it("encodes an SVG that has half a character pair", () => {
  expect(svgUrl("<a>\u{1F600}\uD83D</a>")).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent("<a>\u{1F600}\uFFFD</a>")}`);
});
