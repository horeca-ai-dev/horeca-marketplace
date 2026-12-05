import { describe, expect, it } from "vitest";
import { categoryTableRows, type CategoryTreeInput } from "./tree-rows";

const node = (
  id: string,
  depth: number,
  isActive: boolean,
  children: CategoryTreeInput[] = [],
): CategoryTreeInput => ({ id, name: id, depth, isActive, children });

describe("categoryTableRows", () => {
  it("lists a parent, then its sub-categories, in tree order", () => {
    const rows = categoryTableRows([
      node("a", 1, true, [
        node("a1", 2, true, [node("a1x", 3, true)]),
        node("a2", 2, true),
      ]),
      node("b", 1, true),
    ]);
    expect(rows.map((r) => [r.id, r.depth])).toEqual([
      ["a", 1],
      ["a1", 2],
      ["a1x", 3],
      ["a2", 2],
      ["b", 1],
    ]);
    expect(rows.every((r) => r.state === "active")).toBe(true);
  });

  it("offers a sub-category down to the third level only", () => {
    const rows = categoryTableRows([
      node("a", 1, true, [node("a1", 2, true, [node("a1x", 3, true)])]),
    ]);
    expect(rows.map((r) => r.canAddChild)).toEqual([true, true, false]);
  });

  it("an inactive category is `inactive`; active ones below it are `hidden`", () => {
    const rows = categoryTableRows([
      node("a", 1, false, [
        node("a1", 2, true, [node("a1x", 3, true)]),
        node("a2", 2, false),
      ]),
      node("b", 1, true),
    ]);
    expect(rows.map((r) => [r.id, r.state])).toEqual([
      ["a", "inactive"],
      ["a1", "hidden"],
      ["a1x", "hidden"],
      ["a2", "inactive"],
      ["b", "active"],
    ]);
  });

  it("offers no sub-category below an inactive or hidden category", () => {
    const rows = categoryTableRows([
      node("a", 1, false, [node("a1", 2, true)]),
      node("b", 1, true, [node("b1", 2, false)]),
    ]);
    expect(rows.map((r) => [r.id, r.canAddChild])).toEqual([
      ["a", false],
      ["a1", false],
      ["b", true],
      ["b1", false],
    ]);
  });

  it("keeps the category's own flag, whatever is above it", () => {
    const [, child] = categoryTableRows([
      node("a", 1, false, [node("a1", 2, true)]),
    ]);
    expect(child).toMatchObject({ isActive: true, state: "hidden" });
  });

  it("an empty tree gives no rows", () => {
    expect(categoryTableRows([])).toEqual([]);
  });
});
