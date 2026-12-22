import { describe, expect, it } from "vitest";
import { linkHint, linkToOpen } from "./links";

const click = { button: 0, ctrlKey: false, metaKey: false };

describe("linkToOpen", () => {
  it("needs the platform's modifier", () => {
    const url = "https://example.com/a?b=1";
    expect(linkToOpen(click, url, "macos")).toBeNull();
    expect(linkToOpen({ ...click, metaKey: true }, url, "macos")).toBe(url);
    expect(linkToOpen({ ...click, ctrlKey: true }, url, "macos")).toBeNull();
    expect(linkToOpen({ ...click, ctrlKey: true }, url, "other")).toBe(url);
    expect(linkToOpen({ ...click, ctrlKey: true, button: 2 }, url, "other")).toBeNull();
  });

  it("opens web addresses only", () => {
    for (const uri of ["file:///etc/passwd", "javascript:alert(1)", "vscode://x", "not a link"]) {
      expect(linkToOpen({ ...click, ctrlKey: true }, uri, "other")).toBeNull();
    }
  });
});

it("says where a link goes", () => {
  expect(linkHint("https://example.com", "macos")).toBe("https://example.com\nCmd+click to open");
});
