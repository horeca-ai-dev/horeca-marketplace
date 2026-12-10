/**
 * /admin/kategorije (D14-A3; DESIGN.md → Screens, Admin): the category tree — add a root or a sub-category, rename,
 * deactivate, reactivate. Attribute definitions come from the seed and are not shown or edited here.
 *
 * Reads through Member B's `listCategoryTree` (matrix: category.view — the platform also gets the inactive
 * categories); the writes are his Server Actions (`src/server/actions/categories.ts`, matrix: category.create /
 * .update / .deactivate / .reactivate — the platform only), called by the client view. A buyer or a supplier never
 * gets here: requireArea answers 404, and the actions answer NOT_FOUND to them.
 *
 * The whole tree is one small table (a few dozen rows, three levels): no paging, no sorting — the order is the
 * tree's own (a parent, then its sub-categories, siblings by position).
 */
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { categoryTableRows } from "@/lib/categories/tree-rows";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listCategoryTree } from "@/server/domain/categories";
import { loadPage } from "@/server/http/load-page";
import { CategoriesTree } from "./categories-tree";

export default async function AdminCategoriesPage() {
  const { actor } = await requireArea("/admin");
  const result = await loadPage(() =>
    withTx(actor, (tx) => listCategoryTree(tx, actor)),
  );
  if (!result.ok) return <ForbiddenPage area="admin" />;
  return <CategoriesTree rows={categoryTableRows(result.data)} />;
}
