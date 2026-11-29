/**
 * /dev/style → "CSV import" (D8-B5): the real ImportReport with sample imports, for the states that are hard to reach
 * by hand — the worker reads a small file in a second, and a failure needs a broken bucket or a 30-minute wait.
 *
 *   ?import=validating | validated | completed | failed     which sample
 *
 * The buttons of the `validated` sample are the real ones without an action: the screen's own (LatestImport) call
 * Server Actions and poll, which a specimen sheet must not do.
 */
import Link from "next/link";
import { ImportReport } from "@/components/domain/import-report";
import { Button } from "@/components/ui/button";
import type { ImportView } from "@/lib/csv-import/view";
import { cn } from "@/lib/utils";
import { Section } from "./section";

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const SAMPLES = ["validating", "validated", "completed", "failed"] as const;
type Sample = (typeof SAMPLES)[number];

const BASE: ImportView = {
  id: "00000000-0000-4000-8000-00000000c5f1",
  filename: "frizideri-novembar.csv",
  category: "Rashladni uređaji › Frižideri",
  status: "validating",
  uploadedDate: "29.11.2026",
  uploadedTime: "14:05",
  totalRows: 0,
  validRows: 0,
  invalidRows: 0,
  createdCount: 0,
  updatedCount: 0,
  errorMessage: null,
  issues: [],
  issueCount: 0,
};

const ISSUES = [
  {
    row: 4,
    column: "base_price",
    message: "Cijena mora biti broj veći od nule.",
  },
  { row: 9, column: "unit", message: "Nepoznata jedinica mjere „kom.“." },
  { row: 12, column: "", message: "Šifra (SKU) se ponavlja u redu 7." },
];

const SAMPLE_VIEWS: Record<Sample, ImportView> = {
  validating: BASE,
  validated: {
    ...BASE,
    status: "validated",
    totalRows: 50,
    validRows: 47,
    invalidRows: 3,
    issues: ISSUES,
    issueCount: 3,
  },
  completed: {
    ...BASE,
    status: "completed",
    totalRows: 50,
    validRows: 47,
    invalidRows: 3,
    createdCount: 40,
    updatedCount: 7,
    issues: ISSUES,
    issueCount: 3,
  },
  failed: {
    ...BASE,
    status: "failed",
    errorMessage:
      "Provjera nije završena u roku od 30 minuta. Otpremite fajl ponovo.",
  },
};

const LABELS: Record<Sample, string> = {
  validating: "Validating",
  validated: "Validated, with errors",
  completed: "Completed",
  failed: "Failed",
};

export function ImportSection({ searchParams }: { searchParams: Params }) {
  const wanted = one(searchParams.import);
  const sample: Sample = SAMPLES.includes(wanted as Sample)
    ? (wanted as Sample)
    : "validated";
  const href = (next: Sample) => {
    const params = new URLSearchParams({ import: next });
    return `?${params.toString()}#csv-import`;
  };

  return (
    <div id="csv-import">
      <Section
        title="CSV import report"
        note="ImportReport as /supplier/import shows the latest import: the status sentence, the counts, the per-row errors and the error CSV. The validated sample has the screen's one primary action."
      >
        <nav
          aria-label="CSV import samples"
          className="mb-6 flex flex-wrap gap-2"
        >
          {SAMPLES.map((s) => (
            <Button
              key={s}
              asChild
              variant={s === sample ? "secondary" : "ghost"}
              className={cn(s === sample && "border-primary")}
            >
              <Link
                href={href(s)}
                replace
                scroll={false}
                aria-current={s === sample ? "true" : undefined}
              >
                {LABELS[s]}
              </Link>
            </Button>
          ))}
        </nav>
        <div className="max-w-5xl">
          <ImportReport
            view={SAMPLE_VIEWS[sample]}
            actions={
              sample === "validated" ? (
                <>
                  <Button type="button" variant="primary">
                    Uvezite 47 ispravnih redova
                  </Button>
                  <Button type="button" variant="secondary">
                    Otkažite uvoz
                  </Button>
                </>
              ) : sample === "validating" ? (
                <Button type="button" variant="secondary">
                  Otkažite uvoz
                </Button>
              ) : undefined
            }
          />
        </div>
      </Section>
    </div>
  );
}
