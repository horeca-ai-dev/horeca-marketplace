/**
 * The path from the root of the category tree down to one category (D7-A1: the filter panel's category
 * steps and the category chip's name). Structural on purpose — any tree of `{ id, name, children }`
 * (the domain's `CategoryNode` is one), so nothing here imports the server.
 */
export type CategoryTreeNode = {
  id: string;
  name: string;
  children: readonly CategoryTreeNode[];
};

export type CategoryStep = { id: string; name: string };

/** Root first, the category itself last; `[]` when the id is not in the tree (unknown, inactive). */
export function categoryPathOf(
  tree: readonly CategoryTreeNode[],
  categoryId: string,
): CategoryStep[] {
  for (const node of tree) {
    const step = { id: node.id, name: node.name };
    if (node.id === categoryId) return [step];
    const below = categoryPathOf(node.children, categoryId);
    if (below.length > 0) return [step, ...below];
  }
  return [];
}
