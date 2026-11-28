/**
 * /supplier/products/<id>/edit — placeholder until the product form lands (D6-A2), the target of a row
 * click in the product table. Reads nothing yet; D6-A2 loads the product through the domain (own
 * products only — anything else is a 404).
 */
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/domain/shell/page-header";

export default async function EditProductPage() {
  const t = await getTranslations();
  return (
    <PageHeader
      title={t("products.editTitle")}
      description={t("placeholder.description")}
    />
  );
}
