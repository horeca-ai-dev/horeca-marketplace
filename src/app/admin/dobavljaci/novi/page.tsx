/**
 * /admin/dobavljaci/novi (D16-A0; DESIGN.md → Screens, Admin; decision 012 §8): the "Create supplier" form. A page and
 * not a dialog: ten fields do not fit a short dialog.
 *
 * The write is Member B's `createSupplierAction` (matrix: supplier.create — the platform only), called by the client
 * view, which then shows the set-password link ONCE in place of the form (`create-supplier.tsx`). This page reads
 * nothing. A buyer or a supplier never gets here: requireArea answers 404, and the action answers NOT_FOUND to them.
 */
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { ADMIN_SUPPLIERS_PATH } from "@/lib/admin/suppliers";
import { requireArea } from "@/server/auth/guard";
import { CreateSupplier } from "./create-supplier";

export default async function AdminNewSupplierPage() {
  await requireArea("/admin");
  const t = await getTranslations("adminSuppliers.new");
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        action={
          <Button asChild variant="secondary">
            <Link href={ADMIN_SUPPLIERS_PATH}>{t("back")}</Link>
          </Button>
        }
      />
      <CreateSupplier />
    </>
  );
}
