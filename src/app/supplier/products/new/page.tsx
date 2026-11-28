/**
 * /supplier/products/new — placeholder until the product form lands (D6-A2). Reads nothing: the
 * supplier layout's guard already decided who may be here, and the form will create through the domain.
 */
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/domain/shell/page-header";

export default async function NewProductPage() {
  const t = await getTranslations();
  return (
    <PageHeader
      title={t("products.newTitle")}
      description={t("placeholder.description")}
    />
  );
}
