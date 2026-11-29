import { describe, expect, it } from "vitest";
import { categoryPathOf, type CategoryTreeNode } from "./category-path";

const node = (
  id: string,
  children: CategoryTreeNode[] = [],
): CategoryTreeNode => ({ id, name: id.toUpperCase(), children });

const TREE = [
  node("a", [node("a1", [node("a1x"), node("a1y")]), node("a2")]),
  node("b", [node("b1")]),
];

describe("categoryPathOf", () => {
  it.each([
    ["a", ["a"]],
    ["a2", ["a", "a2"]],
    ["a1y", ["a", "a1", "a1y"]],
    ["b1", ["b", "b1"]],
  ])("%s", (id, path) => {
    expect(categoryPathOf(TREE, id).map((step) => step.id)).toEqual(path);
  });

  it("carries the names and nothing else", () => {
    expect(categoryPathOf(TREE, "b1")).toEqual([
      { id: "b", name: "B" },
      { id: "b1", name: "B1" },
    ]);
  });

  it("a category that is not in the tree has no path", () => {
    expect(categoryPathOf(TREE, "zzz")).toEqual([]);
    expect(categoryPathOf([], "a")).toEqual([]);
  });
});
