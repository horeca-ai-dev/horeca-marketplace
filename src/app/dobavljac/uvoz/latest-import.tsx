"use client";

/**
 * "Posljednji uvoz" (D8-B5; matrix: csvImport.confirm / .cancel — every supplier member): the newest import's report
 * with the actions its status allows.
 *
 * - `validated` with valid rows: "Uvezite N ispravnih redova" — the one primary (green) button of the screen.
 * - `uploaded` / `validating` / `validated`: "Otkažite uvoz" (secondary). No confirmation dialog: nothing is lost —
 *   the products are untouched until the import runs, and the file can be uploaded again.
 * - `importing`: nothing to click. It runs in one transaction and cannot be stopped halfway.
 * - Polling: while the worker is busy (isRunning) the page re-reads itself every 2 s with `router.refresh()` — the
 *   same pattern as the product images. The worker is another process and cannot tell the browser it is done.
 *   Pauses in a hidden tab; after three minutes it stops with a note and a button that starts it again.
 * - After an action: a toast and `router.refresh()`. A 409 (state moved on meanwhile) refreshes too.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ImportReport } from "@/components/domain/import-report";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { loadPage } from "@/lib/auth/load-page";
import {
  canCancel,
  importActionFailure,
  isRunning,
  type ImportView,
} from "@/lib/csv-import/view";
import {
  cancelCsvImportAction,
  confirmCsvImportAction,
} from "@/server/actions/csv-imports";

const POLL_MS = 2000;
/** 90 × 2 s: a 5,000-row file validates in well under a minute and imports in a few. */
const POLL_MAX_TICKS = 90;

type Pending = "confirm" | "cancel" | null;

export function LatestImport({
  view,
  readOnly,
}: {
  view: ImportView;
  /** A suspended supplier sees the report without actions (the page says why). */
  readOnly: boolean;
}) {
  const t = useTranslations("imports.report");
  const tAll = useTranslations();
  const router = useRouter();
  const [pending, setPending] = useState<Pending>(null);
  const [slow, setSlow] = useState(false);
  const [round, setRound] = useState(0);

  const running = isRunning(view.status);
  useEffect(() => {
    if (!running) return;
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      ticks += 1;
      if (ticks > POLL_MAX_TICKS) {
        window.clearInterval(timer);
        setSlow(true);
        return;
      }
      router.refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, round, router]);

  async function act(kind: "confirm" | "cancel") {
    setPending(kind);
    const action =
      kind === "confirm" ? confirmCsvImportAction : cancelCsvImportAction;
    const result = await action({ importId: view.id }).catch(() => undefined);
    setPending(null);
    if (result?.data) {
      notify.success(t(`done.${kind}`));
      setSlow(false);
      router.refresh();
      return;
    }
    const failure = importActionFailure(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/prijava");
      return;
    }
    notify.error(tAll(failure.key));
    // The import may have moved on (another tab, the worker): show what the server has now.
    router.refresh();
  }

  const spinner = (
    <span
      aria-hidden="true"
      className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );

  const showConfirm = view.status === "validated" && view.validRows > 0;
  const hasActions = !readOnly && (showConfirm || canCancel(view.status));
  const actions = !hasActions ? null : (
    <>
      {showConfirm ? (
        <Button
          variant="primary"
          disabled={pending !== null}
          onClick={() => void act("confirm")}
        >
          {pending === "confirm" ? (
            <>
              {spinner}
              {t("confirming")}
            </>
          ) : (
            t("confirm", { count: view.validRows })
          )}
        </Button>
      ) : null}
      {canCancel(view.status) ? (
        <Button
          variant="secondary"
          disabled={pending !== null}
          onClick={() => void act("cancel")}
        >
          {pending === "cancel" ? (
            <>
              {spinner}
              {t("cancelling")}
            </>
          ) : (
            t("cancel")
          )}
        </Button>
      ) : null}
    </>
  );

  return (
    <section
      aria-labelledby="import-latest"
      className="flex flex-col gap-4 border-t border-border pt-8"
    >
      <h2 id="import-latest" className="text-xl">
        {tAll("imports.latest.heading")}
      </h2>
      <ImportReport view={view} actions={actions} />
      {running && slow ? (
        <div
          role="status"
          className="flex max-w-3xl flex-wrap items-center gap-3 rounded-md bg-attention-bg p-3 text-sm text-attention-text"
        >
          {t("slow")}
          <Button
            variant="secondary"
            onClick={() => {
              setSlow(false);
              setRound((n) => n + 1);
              router.refresh();
            }}
          >
            {t("refresh")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
