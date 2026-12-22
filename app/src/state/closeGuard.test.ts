import { describe, expect, it } from "vitest";
import { closeGuard } from "./closeGuard";

const at = (status: "working" | "idle" | "exited" | "starting") => ({ status, since: 0, exitCode: status === "exited" ? 0 : null });

describe("closeGuard", () => {
  it("closes at once when nothing runs and nothing is unsaved", () => {
    expect(closeGuard({}, {}, {})).toBeNull();
    expect(closeGuard({ a: at("exited") }, { a: false }, { a: 0 })).toBeNull();
  });

  it("counts every Claude that has not exited, idle ones included", () => {
    expect(closeGuard({ a: at("working"), b: at("idle"), c: at("starting"), d: at("exited") }, {}, {})).toEqual({
      running: 3,
      unsaved: 0,
      notes: 0,
    });
  });

  it("counts editors with unsaved edits", () => {
    expect(closeGuard({ a: at("exited") }, { a: true, b: false, c: true }, {})).toEqual({ running: 0, unsaved: 2, notes: 0 });
  });

  it("counts review notes that were not sent", () => {
    expect(closeGuard({}, {}, { a: 2, b: 0, c: 1 })).toEqual({ running: 0, unsaved: 0, notes: 3 });
  });
});
