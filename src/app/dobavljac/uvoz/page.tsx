/**
 * /dobavljac/uvoz (D8-B5, FR-009): the supplier's CSV import — a new upload, the latest import's report with its
 * actions, and every import so far (paging and the open row in the URL, table-url.ts).
 *
 * Reads in one transaction through the domain (rule 4): the latest import, the page of imports (both also mark stuck
 * imports failed — recoverStuckImports), the leaf categories (the picker and the category names) and the company
 * profile (a suspended supplier sees everything read-only). The upload is a route handler (POST /api/csv-imports);
 * confirm and cancel are Server Actions (src/server/actions/csv-imports.ts).
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { isActive } from "@/lib/csv-import/view";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listLeafCategories } from "@/server/domain/categories";
import { listCsvImports } from "@/server/domain/csv-imports";
import { getOrgProfile } from "@/server/domain/org-profile";
import { loadPage } from "@/server/http/load-page";
import { ImportUpload } from "./import-upload";
import { ImportsTable } from "./imports-table";
import { LatestImport } from "./latest-import";
import { toImportView } from "./to-view";

const PAGE_SIZE = 25;
const PATH = "/dobavljac/uvoz";

const one = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/** `?page=` as a page number; anything else is page 1. */
function readPage(value: string | undefined): number {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 1 ? page : 1;
}

export default async function SupplierImportPage({
  searchParams,
}: PageProps<"/dobavljac/uvoz">) {
  const { actor } = await requireArea("/dobavljac");
  const params = await searchParams;
  const page = readPage(one(params.page));
  const openId = one(params.open);

  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      latest: await listCsvImports(tx, actor, { page: 1, pageSize: 1 }),
      imports: await listCsvImports(tx, actor, { page, pageSize: PAGE_SIZE }),
      categories: await listLeafCategories(tx, actor),
      profile: await getOrgProfile(tx, actor),
    })),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const { latest, imports, categories, profile } = result.data;
  // A page past the end (an old link) is not "no imports": go to page 1.
  if (imports.items.length === 0 && page > 1) {
    const query = new URLSearchParams();
    if (openId) query.set("open", openId);
    redirect(pageHref(PATH, query, 1));
  }

  const categoryLabel = new Map(categories.map((c) => [c.id, c.label]));
  const rows = imports.items.map((r) => toImportView(r, categoryLabel));
  const newest = latest.items[0]
    ? toImportView(latest.items[0], categoryLabel)
    : null;
  // A cancelled import needs nothing more from the supplier: it stays in the list below only.
  const shownLatest = newest && newest.status !== "cancelled" ? newest : null;
  const open =
    [...rows, ...(newest ? [newest] : [])].find((r) => r.id === openId) ?? null;

  const readOnly = profile.status === "suspended";
  const blocked = readOnly
    ? ("suspended" as const)
    : newest && isActive(newest.status)
      ? ("active" as const)
      : null;

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.supplier.import")}
        description={t("imports.description")}
      />
      {readOnly ? (
        <p
          role="status"
          className="mb-6 max-w-[70ch] rounded-md bg-attention-bg p-3 text-sm text-attention-text"
        >
          {t("imports.suspended")}
        </p>
      ) : null}
      <div className="flex flex-col gap-8">
        <ImportUpload
          categories={categories.map((c) => ({ id: c.id, label: c.label }))}
          blocked={blocked}
        />
        {shownLatest ? (
          // Keyed by import: a new upload starts with a fresh polling state.
          <LatestImport
            key={shownLatest.id}
            view={shownLatest}
            readOnly={readOnly}
          />
        ) : null}
        <ImportsTable
          rows={rows}
          open={open}
          readOnly={readOnly}
          pagination={{
            page: imports.page,
            pageSize: imports.pageSize,
            total: imports.total,
          }}
        />
      </div>
    </>
  );
}
