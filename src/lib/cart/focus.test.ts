import { describe, expect, it } from "vitest";
import { focusAfterRemove } from "./focus";

const T = true;
const F = false;

describe("focusAfterRemove", () => {
  it("goes to the next line of the same group", () => {
    expect(focusAfterRemove([[T, T, T]], 0, 0)).toEqual({
      kind: "line",
      group: 0,
      line: 1,
    });
    expect(focusAfterRemove([[T], [T, T, T]], 1, 1)).toEqual({
      kind: "line",
      group: 1,
      line: 2,
    });
  });

  it("goes to the previous line when the removed one was the group's last", () => {
    expect(focusAfterRemove([[T, T, T]], 0, 2)).toEqual({
      kind: "line",
      group: 0,
      line: 1,
    });
  });

  it("prefers the next line over the previous one", () => {
    expect(focusAfterRemove([[T, T, T]], 0, 1)).toEqual({
      kind: "line",
      group: 0,
      line: 2,
    });
  });

  it("goes to the next group when the removed line was the group's only one", () => {
    expect(focusAfterRemove([[T], [T, T], [T]], 0, 0)).toEqual({
      kind: "group",
      group: 1,
    });
    expect(focusAfterRemove([[T], [T], [T]], 1, 0)).toEqual({
      kind: "group",
      group: 2,
    });
  });

  it("goes to the previous group when there is none after it", () => {
    expect(focusAfterRemove([[T, T], [T]], 1, 0)).toEqual({
      kind: "group",
      group: 0,
    });
  });

  it("goes to the empty state when nothing is left", () => {
    expect(focusAfterRemove([[T]], 0, 0)).toEqual({ kind: "empty" });
  });

  it("skips lines that are themselves being removed", () => {
    // The next line is already going: the one after it takes the focus.
    expect(focusAfterRemove([[T, F, T]], 0, 0)).toEqual({
      kind: "line",
      group: 0,
      line: 2,
    });
    // Nothing after it stays: back to the previous one that does.
    expect(focusAfterRemove([[T, F, T, F]], 0, 2)).toEqual({
      kind: "line",
      group: 0,
      line: 0,
    });
  });

  it("skips groups whose lines are all being removed", () => {
    expect(focusAfterRemove([[T], [F], [T]], 0, 0)).toEqual({
      kind: "group",
      group: 2,
    });
    expect(focusAfterRemove([[F], [T], [F, F]], 1, 0)).toEqual({
      kind: "empty",
    });
  });
});
