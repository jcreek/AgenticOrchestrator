import { describe, expect, it } from "vitest";
import { clampFontSize, editorFontOptions } from "./settings";

describe("clampFontSize", () => {
  it("keeps a hand-edited size readable", () => {
    expect([0, 12, 13.6, 900, Number.NaN].map(clampFontSize)).toEqual([8, 12, 14, 32, 8]);
  });
});

describe("editorFontOptions", () => {
  it("scales the line height with the font size", () => {
    expect(editorFontOptions(12)).toEqual({ fontSize: 12, lineHeight: 18 });
    expect(editorFontOptions(16)).toEqual({ fontSize: 16, lineHeight: 24 });
  });
});
