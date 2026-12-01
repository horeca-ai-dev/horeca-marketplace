/**
 * /buyer/orders/{orderId}/confirmation — where the checkout sends the buyer after an order was placed.
 *
 * PLACEHOLDER until D9-A2: there is no order read yet (`order.view` queries are D10-B1), so this page shows a
 * general "received" text and reads nothing — not even the id in its address, which it therefore cannot
 * check. D9-A2 replaces it with the order (number, sub-orders per mode, amounts) read through the domain.
 */
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/domain/empty-state";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import { requireArea } from "@/server/auth/guard";

export default async function OrderConfirmationPage() {
  await requireArea("/buyer");
  const t = await getTranslations("checkout.confirmation");
  return (
    <>
      <PageHeader title={t("title")} />
      <EmptyState
        message={t("message")}
        action={
          <Button asChild>
            <Link href={CATALOGUE_HREF}>{t("action")}</Link>
          </Button>
        }
      />
    </>
  );
}
