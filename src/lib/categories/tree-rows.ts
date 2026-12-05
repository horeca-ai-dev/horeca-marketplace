/**
 * The admin's category tree as table rows (D14-A3): the nested tree of `listCategoryTree`, flattened in tree order
 * (a parent, then its sub-categories), each row with what the screen shows and offers. Structural on purpose — any
 * tree of `{ id, name, depth, isActive, children }` (the domain's `CategoryNode` is one), so nothing here imports
 * the server.
 *
 * Two different "not shown to buyers and suppliers" states (the domain changes only a category's OWN flag):
 *   - `inactive`  the category itself is deactivated — it can be reactivated
 *   - `hidden`    the category is active, but one above it is deactivated — it comes back with that one
 *
 * A sub-category can be added only below an active category whose ancestors are all active (otherwise the domain
 * answers 409 CATEGORY_INACTIVE) and only down to the third level (`MAX_CATEGORY_DEPTH`). Whether the category has
 * products is not known here: the domain answers 409 CATEGORY_HAS_PRODUCTS and the dialog shows its text.
 */

/** The deepest level of the tree (decision 10.1; the domain's `MAX_CATEGORY_DEPTH`). */
export const CATEGORY_MAX_DEPTH = 3;

export type CategoryTreeInput = {
  id: string;
  name: string;
  /** 1 = root. */
  depth: number;
  isActive: boolean;
  children: readonly CategoryTreeInput[];
};

export type CategoryState = "active" | "inactive" | "hidden";

export type CategoryTableRow = {
  id: string;
  name: string;
  depth: number;
  /** The category's own flag: decides between "Deaktivirajte" and "Aktivirajte". */
  isActive: boolean;
  state: CategoryState;
  canAddChild: boolean;
};

export function categoryTableRows(
  tree: readonly CategoryTreeInput[],
): CategoryTableRow[] {
  const rows: CategoryTableRow[] = [];
  const walk = (
    nodes: readonly CategoryTreeInput[],
    ancestorsActive: boolean,
  ) => {
    for (const node of nodes) {
      const shown = ancestorsActive && node.isActive;
      rows.push({
        id: node.id,
        name: node.name,
        depth: node.depth,
        isActive: node.isActive,
        state: !node.isActive
          ? "inactive"
          : ancestorsActive
            ? "active"
            : "hidden",
        canAddChild: shown && node.depth < CATEGORY_MAX_DEPTH,
      });
      walk(node.children, shown);
    }
  };
  walk(tree, true);
  return rows;
}
