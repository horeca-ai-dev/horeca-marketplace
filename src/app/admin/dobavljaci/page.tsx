/**
 * /admin/dobavljaci (D16-A0; DESIGN.md → Screens, Admin): every supplier in a compact table, paged in the URL
 * (`?page=<n>`), and the way to "Create supplier" (`new/`) — the view's one green button.
 *
 * Reads through `listSuppliers` (matrix: supplier.list — the platform only): company data only. The set-password
 * link of a new supplier is never read here — it is shown once, on the create page, straight from the action's answer.
 * A buyer or a supplier never gets here: requireArea answers 404.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import {
  ADMIN_NEW_SUPPLIER_PATH,
  ADMIN_SUPPLIERS_PATH,
  readSuppliersQuery,
} from "@/lib/admin/suppliers";
import { formatDate } from "@/lib/format";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listSuppliers } from "@/server/domain/suppliers";
import { loadPage } from "@/server/http/load-page";
import { SuppliersTable } from "./suppliers-table";

export default async function AdminSuppliersPage({
  searchParams,
}: PageProps<"/admin/dobavljaci">) {
  const { actor } = await requireArea("/admin");
  const input = readSuppliersQuery(await searchParams);

  const result = await loadPage(() =>
    withTx(actor, (tx) => listSuppliers(tx, actor, input)),
  );
  if (!result.ok) return <ForbiddenPage area="admin" />;
  const list = result.data;
  // A page past the end (an old link) is not "no suppliers": go to page 1.
  if (list.items.length === 0 && input.page > 1) {
    redirect(pageHref(ADMIN_SUPPLIERS_PATH, new URLSearchParams(), 1));
  }

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.admin.suppliers")}
        description={t("adminSuppliers.description")}
        action={
          // With no suppliers yet the table's empty state carries this button: one green button per view.
          list.total > 0 ? (
            <Button asChild variant="primary">
              <Link href={ADMIN_NEW_SUPPLIER_PATH}>
                {t("adminSuppliers.create")}
              </Link>
            </Button>
          ) : null
        }
      />
      <SuppliersTable
        // The date is written on the server, in the app's time zone: the same text before and after hydration.
        rows={list.items.map((item) => ({
          ...item,
          created: formatDate(new Date(item.createdAt)),
        }))}
        pagination={{
          page: list.page,
          pageSize: list.pageSize,
          total: list.total,
        }}
      />
    </>
  );
}
