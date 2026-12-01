import { describe, expect, it } from "vitest";
import { compareSubOrderNumbers, subOrderSequence } from "./sub-order-number";

describe("sub-order numbers", () => {
  it("reads the numeric suffix", () => {
    expect(subOrderSequence("ORD-2026-000123-1")).toBe(1);
    expect(subOrderSequence("ORD-2026-000123-10")).toBe(10);
    expect(subOrderSequence("ORD-2026-000123")).toBe(123);
    expect(subOrderSequence("ORD-2026-000123-x")).toBeNaN();
    expect(subOrderSequence("ORD-2026-000123-")).toBeNaN();
  });

  it("sorts -2 before -10 (plain text would not)", () => {
    const numbers = [
      "ORD-2026-000123-10",
      "ORD-2026-000123-2",
      "ORD-2026-000123-1",
      "ORD-2026-000123-11",
    ];
    expect([...numbers].sort()).toEqual([
      "ORD-2026-000123-1",
      "ORD-2026-000123-10",
      "ORD-2026-000123-11",
      "ORD-2026-000123-2",
    ]);
    expect([...numbers].sort(compareSubOrderNumbers)).toEqual([
      "ORD-2026-000123-1",
      "ORD-2026-000123-2",
      "ORD-2026-000123-10",
      "ORD-2026-000123-11",
    ]);
  });

  it("puts numbers without a numeric suffix last, as plain text; equal numbers compare 0", () => {
    expect(
      ["X-b", "ORD-1-2", "X-a", "ORD-1-1"].sort(compareSubOrderNumbers),
    ).toEqual(["ORD-1-1", "ORD-1-2", "X-a", "X-b"]);
    expect(compareSubOrderNumbers("ORD-1-3", "ORD-1-3")).toBe(0);
    expect(compareSubOrderNumbers("X-a", "X-a")).toBe(0);
  });
});
