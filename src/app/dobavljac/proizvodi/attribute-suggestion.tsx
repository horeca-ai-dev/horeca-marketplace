"use client";

/**
 * The AI attribute suggestion on the product form (stretch S3, D17-A1; matrix: ai.suggestAttributes; DESIGN.md →
 * AiSuggestion). The pure parts — rows, decisions, the URL — are in `src/lib/products/attribute-suggestion.ts`.
 *
 * - ASK: the button sends the category and the description AS THEY ARE ON THE FORM (the product may be unsaved) →
 *   `{ requestId }` → `?ai=<requestId>` (replace, no scroll; `category` stays). The page — a Server Component —
 *   reads the suggestion and passes it back as `suggestion`.
 * - WAIT: while it is `pending` the page re-reads itself every 2 s with `router.refresh()` (visible tab only), the
 *   same pattern as the CSV import. The form stays mounted through all of it, so nothing typed is lost: the
 *   values live in React Hook Form, never in the URL.
 * - SHOW: one row under each attribute field that got a value — „Prihvatite" / „Izmijenite" / „Odbacite". Accepting
 *   only fills the form field (`setValue`); NOTHING is saved until the supplier saves the form.
 * - A row never disappears and keeps its height, so nothing jumps and the keyboard focus always has a place
 *   to go: after a click it moves to the row's next button (or, for „Izmijenite", into the field).
 * - Neutral look: no icon, no colour of its own; the badge „AI prijedlog" is the neutral tone. No green button.
 */
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  useWatch,
  type Control,
  type UseFormGetValues,
  type UseFormSetFocus,
  type UseFormSetValue,
} from "react-hook-form";
import { ToneBadge } from "@/components/domain/status-badge/tone-badge";
import { Button } from "@/components/ui/button";
import { classifyActionResult } from "@/lib/actions/classify";
import { loadPage } from "@/lib/auth/load-page";
import {
  canRequestSuggestion,
  decide,
  decisionsFor,
  NO_DECISIONS,
  rowState,
  suggestionHref,
  suggestionRequestFailure,
  suggestionRows,
  type SuggestionDecision,
  type SuggestionFailureKey,
  type SuggestionRow,
} from "@/lib/products/attribute-suggestion";
import type { ProductFormValues } from "@/lib/products/product-form";
import {
  AI_DESCRIPTION_MAX,
  AI_DESCRIPTION_MIN,
  type AttributeSuggestionView,
} from "@/lib/schemas/ai-suggestion";
import { requestAttributeSuggestionAction } from "@/server/actions/ai-suggestions";
import type { AttributeDefinition } from "@/server/domain/attributes";

const POLL_MS = 2000;
/**
 * 75 × 2 s. The server answers a request that is still pending after 120 s as failed by itself; this only stops a
 * tab that for some reason never gets that answer.
 */
const POLL_MAX_TICKS = 75;

/** What the form page passes: the suggestion behind `?ai=`, if any. `null` instead of this object = AI is off. */
export type ProductFormAi = { suggestion: AttributeSuggestionView | null };

type Status = "none" | "pending" | "ready" | "failed";

const REQUEST_BUTTON_ID = "product-ai-request";
const STATUS_LINE_ID = "product-ai-status";

const attributeName = (key: string) => `attributes.${key}` as const;

export type AttributeSuggestion = ReturnType<typeof useAttributeSuggestion>;

export function useAttributeSuggestion({
  suggestion,
  definitions,
  getValues,
  setValue,
  setFocus,
}: {
  suggestion: AttributeSuggestionView | null;
  /** The active attribute definitions of the category on screen. */
  definitions: readonly AttributeDefinition[];
  getValues: UseFormGetValues<ProductFormValues>;
  setValue: UseFormSetValue<ProductFormValues>;
  setFocus: UseFormSetFocus<ProductFormValues>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [requesting, setRequesting] = useState(false);
  const [navigating, startNavigation] = useTransition();
  const [failure, setFailure] = useState<SuggestionFailureKey | null>(null);
  /** The server said AI is off (switched off while the form was open): the button goes. */
  const [aiOff, setAiOff] = useState(false);
  /** The request this tab stopped waiting for. */
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  /** The description the suggestion on screen was asked with — known only to the tab that asked. */
  const [asked, setAsked] = useState<{
    requestId: string;
    description: string;
  } | null>(null);
  const [decisions, setDecisions] = useState(NO_DECISIONS);
  const busy = useRef(false);

  const requestId = suggestion?.requestId ?? null;
  const status: Status = !suggestion
    ? "none"
    : suggestion.status === "pending" && gaveUp === suggestion.requestId
      ? "failed"
      : suggestion.status;

  const polling = status === "pending";
  useEffect(() => {
    if (!polling || !requestId) return;
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      ticks += 1;
      if (ticks > POLL_MAX_TICKS) {
        window.clearInterval(timer);
        setGaveUp(requestId);
        return;
      }
      router.refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling, requestId, router]);

  async function request() {
    if (busy.current) return;
    busy.current = true;
    setRequesting(true);
    setFailure(null);
    const categoryId = getValues("categoryId");
    const description = getValues("description");
    const result = await requestAttributeSuggestionAction({
      categoryId,
      description,
    }).catch(() => undefined);
    busy.current = false;
    setRequesting(false);
    // Another category was chosen while we waited: the answer belongs to fields that are gone.
    if (getValues("categoryId") !== categoryId) return;

    const outcome = classifyActionResult(result);
    if (outcome.ok) {
      const { requestId: id } = outcome.data;
      setAsked({ requestId: id, description: description.trim() });
      startNavigation(() => {
        // The address bar, not useSearchParams(): this runs after an await and must see the URL as it is NOW.
        router.replace(suggestionHref(pathname, window.location.search, id), {
          scroll: false,
        });
      });
      return;
    }
    if (outcome.failure.code === "UNAUTHENTICATED") {
      loadPage("/prijava");
      return;
    }
    const failed = suggestionRequestFailure(outcome.failure);
    setFailure(failed.key);
    if (failed.aiOff) setAiOff(true);
  }

  /** Takes the suggestion off the screen. What was accepted stays in the fields. */
  function close() {
    router.replace(suggestionHref(pathname, window.location.search, null), {
      scroll: false,
    });
    // The button that was clicked is about to go; the focus moves to the one that asks again.
    document.getElementById(REQUEST_BUTTON_ID)?.focus();
  }

  const fill = (key: string, value: string | boolean) =>
    setValue(attributeName(key), value, {
      shouldDirty: true,
      shouldValidate: true,
    });
  const change = (
    action: Parameters<typeof decide>[2],
    id: string | null = requestId,
  ) => {
    if (id) setDecisions((state) => decide(state, id, action));
  };

  return {
    status,
    /** Waiting for the action, for the page with the new id, or for the worker. */
    pending: requesting || navigating || status === "pending",
    failure,
    aiOff,
    asked: asked && asked.requestId === requestId ? asked : null,
    rows:
      status === "ready" && suggestion
        ? suggestionRows(definitions, suggestion.fields)
        : [],
    droppedCount: status === "ready" ? (suggestion?.droppedCount ?? 0) : 0,
    decisions: requestId ? decisionsFor(decisions, requestId) : {},
    request,
    close,
    /** Puts the value into the field; `thenEdit` also moves the focus there („Izmijenite"). */
    accept(row: SuggestionRow, thenEdit: boolean) {
      const previous =
        getValues(attributeName(row.key)) ??
        (row.type === "boolean" ? false : "");
      fill(row.key, row.formValue);
      change({ type: "accept", key: row.key, previous });
      if (thenEdit) setFocus(attributeName(row.key));
    },
    reject(row: SuggestionRow) {
      change({ type: "reject", key: row.key });
    },
    /** „Vratite prethodnu vrijednost" (an accepted row) and „Vratite prijedlog" (a rejected one). */
    reopen(row: SuggestionRow, decision: SuggestionDecision) {
      if (decision.status === "accepted") fill(row.key, decision.previous);
      change({ type: "reopen", key: row.key });
    },
  };
}

/** The button and, under it, the one line that says why it is disabled or what happened. */
export function SuggestionControls({
  ai,
  control,
  categoryReady,
  attributeCount,
}: {
  ai: AttributeSuggestion;
  control: Control<ProductFormValues>;
  categoryReady: boolean;
  attributeCount: number;
}) {
  const t = useTranslations("products.form.ai");
  const tAll = useTranslations();
  const description = useWatch({ control, name: "description" });
  const limits = { min: AI_DESCRIPTION_MIN, max: AI_DESCRIPTION_MAX };

  const state = canRequestSuggestion({
    categoryReady,
    attributeCount,
    description,
  });
  const failureText = !ai.failure
    ? null
    : ai.failure === "products.form.ai.errors.description"
      ? tAll(ai.failure, limits)
      : tAll(ai.failure);

  let line: { text: string; problem: boolean };
  if (failureText) line = { text: failureText, problem: true };
  else if (ai.status === "failed") line = { text: t("failed"), problem: true };
  else if (ai.status === "ready" && ai.rows.length === 0)
    line = { text: t("empty"), problem: false };
  else if (
    ai.status === "ready" &&
    ai.asked &&
    ai.asked.description !== description.trim()
  )
    line = { text: t("descriptionChanged"), problem: false };
  else if (state === "description")
    line = { text: t("hint.description", limits), problem: false };
  else if (state !== "ok") line = { text: t(`hint.${state}`), problem: false };
  else line = { text: t("hint.ready"), problem: false };

  return (
    <div className="flex flex-col items-start gap-1">
      {ai.aiOff ? null : (
        <Button
          id={REQUEST_BUTTON_ID}
          type="button"
          variant="secondary"
          disabled={ai.pending || state !== "ok"}
          aria-describedby={STATUS_LINE_ID}
          onClick={() => void ai.request()}
        >
          {ai.pending ? (
            <>
              <span
                aria-hidden="true"
                className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
              {t("pending")}
            </>
          ) : ai.status === "none" ? (
            t("request")
          ) : (
            t("requestAgain")
          )}
        </Button>
      )}
      {/* Always there, two lines high: a text that appears or changes moves nothing. */}
      <p
        id={STATUS_LINE_ID}
        role="status"
        className={`min-h-10 max-w-[70ch] text-sm ${
          line.problem ? "text-negative-text" : "text-muted-foreground"
        }`}
      >
        {line.text}
      </p>
    </div>
  );
}

/** Above the attribute fields once a suggestion with at least one row is on screen. */
export function SuggestionSummary({ ai }: { ai: AttributeSuggestion }) {
  const t = useTranslations("products.form.ai");
  if (ai.rows.length === 0) return null;
  return (
    <div
      role="status"
      className="flex flex-col items-start gap-2 rounded-md bg-surface p-3"
    >
      <ToneBadge tone="neutral">{t("badge")}</ToneBadge>
      <p className="max-w-[70ch] text-sm">
        {t("summary", { count: ai.rows.length })}
        {ai.droppedCount > 0
          ? ` ${t("dropped", { count: ai.droppedCount })}`
          : null}
      </p>
      <Button type="button" variant="ghost" onClick={ai.close}>
        {t("close")}
      </Button>
    </div>
  );
}

/** The suggestion for ONE attribute, drawn under its field. */
export function SuggestionRowView({
  ai,
  row,
  control,
}: {
  ai: AttributeSuggestion;
  row: SuggestionRow;
  control: Control<ProductFormValues>;
}) {
  const t = useTranslations("products.form.ai");
  const current = useWatch({ control, name: attributeName(row.key) });
  const decision = ai.decisions[row.key];
  const state = rowState(row, decision, current);

  // The clicked button is replaced by another one: the focus goes to the row's first button instead of nowhere.
  const actions = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    actions.current?.querySelector("button")?.focus();
  }, [state]);
  const act = (run: () => void) => () => {
    refocus.current = true;
    run();
  };

  const value =
    typeof row.display === "boolean"
      ? t(row.display ? "yes" : "no")
      : row.display;
  const label = { label: row.label };

  return (
    <div className="flex flex-col gap-1 rounded-md bg-surface p-2 text-sm">
      <p>
        {t("row.value", { value })}
        {state === "open" ? null : (
          <span className="text-muted-foreground"> {t(`row.${state}`)}</span>
        )}
      </p>
      {/* One button high in every state, "Već uneseno" included. */}
      <div ref={actions} className="flex min-h-(--control-h) flex-wrap gap-2">
        {state === "open" ? (
          <>
            <Button
              type="button"
              aria-label={t("row.acceptLabel", label)}
              onClick={act(() => ai.accept(row, false))}
            >
              {t("row.accept")}
            </Button>
            <Button
              type="button"
              aria-label={t("row.editLabel", label)}
              // No refocus: the focus goes into the field itself.
              onClick={() => ai.accept(row, true)}
            >
              {t("row.edit")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-label={t("row.rejectLabel", label)}
              onClick={act(() => ai.reject(row))}
            >
              {t("row.reject")}
            </Button>
          </>
        ) : decision ? (
          <Button
            type="button"
            aria-label={t(
              decision.status === "accepted"
                ? "row.undoLabel"
                : "row.restoreLabel",
              label,
            )}
            onClick={act(() => ai.reopen(row, decision))}
          >
            {t(decision.status === "accepted" ? "row.undo" : "row.restore")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
