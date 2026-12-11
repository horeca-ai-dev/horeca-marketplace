/**
 * /kupac/zahtjevi/novi (stretch S5, S5-A1; ADR 019 §1–2; matrix: rfq.create — every buyer member): the form of a
 * new request for quote. A page, not a dialog: seven fields and a list of suppliers.
 *
 * Reads in one transaction through the domain (rule 4): the suppliers the buyer may name (`listRfqSuppliers` —
 * approved, never its own company, with „active contract" per supplier), the buyer's own, not archived delivery
 * locations, and the date window the domain accepts for the last day (today … +60 days, the database's clock in
 * Podgorica). The write is `createRfqAction`, called by the form; the domain checks everything again.
 */
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatIsoDate } from "@/lib/pricing/display";
import { RFQ_PATH } from "@/lib/rfq/paths";
import { RFQ_QUOTES_DUE_MAX_DAYS } from "@/lib/schemas/rfq";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listLocations } from "@/server/domain/buyer-locations";
import { dateWindow, listRfqSuppliers } from "@/server/domain/rfq";
import { loadPage } from "@/server/http/load-page";
import { RfqForm } from "./rfq-form";

export default async function NewRfqPage() {
  const { actor } = await requireArea("/kupac");
  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      suppliers: await listRfqSuppliers(tx, actor),
      locations: await listLocations(tx, actor),
      window: await dateWindow(tx, RFQ_QUOTES_DUE_MAX_DAYS),
    })),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const { suppliers, locations, window } = result.data;

  const t = await getTranslations("rfq");
  return (
    <>
      <PageHeader
        title={t("form.title")}
        description={t("form.description")}
        action={
          <Button asChild variant="secondary">
            <Link href={RFQ_PATH.buyer}>{t("back")}</Link>
          </Button>
        }
      />
      <RfqForm
        suppliers={suppliers}
        // Only what the select draws: the id it sends, the name and the city it shows.
        locations={locations.map((location) => ({
          id: location.id,
          label: location.label,
          city: location.city,
        }))}
        window={window}
        lastDay={formatIsoDate(window.last)}
      />
    </>
  );
}
