import { expect, it } from "vitest";
import { pagePoint } from "./fileDrop";

it("turns a macOS drop, in window points, into page pixels at any zoom", () => {
  const view = { innerWidth: 700, outerWidth: 1400, devicePixelRatio: 2 };
  expect(pagePoint({ x: 400, y: 200 }, view, "macos")).toEqual({ x: 200, y: 100 });
});

it("turns a Windows drop, in device pixels, into page pixels", () => {
  const view = { innerWidth: 1000, outerWidth: 1010, devicePixelRatio: 1.25 };
  expect(pagePoint({ x: 500, y: 250 }, view, "other")).toEqual({ x: 400, y: 200 });
});
