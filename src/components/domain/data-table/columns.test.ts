import { describe, expect, it } from "vitest";
import { figureClass } from "./columns";

describe("figureClass", () => {
  it("right-aligns an end column and gives it tabular figures", () => {
    expect(figureClass({ align: "end" })).toBe("text-right tabular-nums");
  });

  it("gives a numeric column tabular figures without moving it", () => {
    expect(figureClass({ numeric: true })).toBe("tabular-nums");
    expect(figureClass({ align: "start", numeric: true })).toBe("tabular-nums");
  });

  it("treats an end column the same with or without the numeric flag", () => {
    expect(figureClass({ align: "end", numeric: true })).toBe(
      figureClass({ align: "end" }),
    );
  });

  it("leaves every other column proportional", () => {
    expect(figureClass({})).toBeUndefined();
    expect(figureClass({ align: "start" })).toBeUndefined();
    expect(figureClass({ numeric: false })).toBeUndefined();
  });
});
