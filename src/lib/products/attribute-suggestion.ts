/**
 * The AI attribute suggestion on the product form (stretch S3, D17-A1; the contract is
 * `src/lib/schemas/ai-suggestion.ts`). Pure — no React, no server code.
 *
 * - URL: `?ai=<requestId>` names the suggestion the form page reads. It always belongs to the category in the
 *   same URL: choosing another category rewrites the whole query, which drops it.
 * - `suggestionRows`: suggested fields → what the form can show and fill. The server has already validated
 *   the values against the category, but the view does not say WHICH category — so everything is checked
 *   again against the definitions on screen and what does not fit is left out (a reloaded or hand-made URL).
 * - Decisions: what the supplier did with each row. Accepting only fills the form field; nothing here saves.
 */
import { z } from "zod";
import type { HandledFailure } from "@/lib/actions/classify";
import { decimalInputText, parseDecimalInput } from "@/lib/number-input";
import {
  AI_DESCRIPTION_MAX,
  AI_DESCRIPTION_MIN,
  type SuggestedAttribute,
} from "@/lib/schemas/ai-suggestion";
import type { AttributeDefinition } from "@/server/domain/attributes";
import type { AttributeFieldValue } from "./product-form";

// ───────────────────────── URL ─────────────────────────

/** The search parameter with the request id: the form writes it, the form pages read it. */
export const AI_SUGGESTION_PARAM = "ai";

/** The `ai` search parameter as a request id, or undefined (missing, repeated, not a UUID). */
export function readSuggestionParam(
  value: string | string[] | undefined,
): string | undefined {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** `pathname` + the current query with the request id set, or — `null` — removed. Every other parameter stays. */
export function suggestionHref(
  pathname: string,
  query: URLSearchParams | string,
  requestId: string | null,
): string {
  const params = new URLSearchParams(query);
  params.delete(AI_SUGGESTION_PARAM);
  if (requestId) params.set(AI_SUGGESTION_PARAM, requestId);
  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}

// ───────────────────────── asking ─────────────────────────

/** Why the button is disabled; `ok` = a suggestion may be asked for. */
export type SuggestionRequestState =
  "ok" | "category" | "noAttributes" | "description";

export function canRequestSuggestion(form: {
  /** A category is chosen and its attribute definitions are on screen. */
  categoryReady: boolean;
  /** The category's active attributes. */
  attributeCount: number;
  description: string;
}): SuggestionRequestState {
  if (!form.categoryReady) return "category";
  if (form.attributeCount === 0) return "noAttributes";
  const length = form.description.trim().length;
  if (length < AI_DESCRIPTION_MIN || length > AI_DESCRIPTION_MAX) {
    return "description";
  }
  return "ok";
}

export type SuggestionFailureKey =
  | `errors.conflict.reason.${
      | "AI_DISABLED"
      | "AI_RATE_LIMITED"
      | "AI_DAILY_CAP_REACHED"
      | "SUPPLIER_SUSPENDED"}`
  | `products.form.ai.errors.${"description" | "generic"}`
  | "products.form.errors.categoryId.unavailable";

/**
 * A failed request → the text under the button. `aiOff`: the server says AI is switched off, so the button goes.
 * Every code is a case: a new one fails lint.
 */
export function suggestionRequestFailure(failure: HandledFailure): {
  key: SuggestionFailureKey;
  aiOff: boolean;
} {
  const say = (key: SuggestionFailureKey, aiOff = false) => ({ key, aiOff });
  switch (failure.code) {
    case "VALIDATION":
      return say(
        "categoryId" in failure.fieldErrors
          ? "products.form.errors.categoryId.unavailable"
          : "products.form.ai.errors.description",
      );
    case "CONFLICT":
      switch (failure.reason) {
        case "AI_DISABLED":
          return say("errors.conflict.reason.AI_DISABLED", true);
        case "AI_RATE_LIMITED":
        case "AI_DAILY_CAP_REACHED":
        case "SUPPLIER_SUSPENDED":
          return say(`errors.conflict.reason.${failure.reason}`);
        default:
          return say("products.form.ai.errors.generic");
      }
    // Not a supplier (NOT_FOUND / FORBIDDEN), no answer, or an unexpected server error.
    case "NOT_FOUND":
    case "FORBIDDEN":
    case "NETWORK":
    case "INTERNAL":
      return say("products.form.ai.errors.generic");
  }
}

// ───────────────────────── rows ─────────────────────────

export type SuggestionRow = {
  key: string;
  /** The attribute's label (the row's buttons name it). */
  label: string;
  type: AttributeDefinition["type"];
  /** What accepting writes into `attributes.<key>` — in the form's own type (text, or a boolean). */
  formValue: AttributeFieldValue;
  /** What the row shows: "300 l", the option's label, the text; a boolean stays one (the UI says Da / Ne). */
  display: string | boolean;
};

function rowFor(
  def: AttributeDefinition,
  value: SuggestedAttribute["value"],
): SuggestionRow | null {
  const row = (formValue: AttributeFieldValue, display: string | boolean) => ({
    key: def.key,
    label: def.label,
    type: def.type,
    formValue,
    display,
  });
  switch (def.type) {
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      const text = decimalInputText(value);
      return row(text, def.unit ? `${text} ${def.unit}` : text);
    }
    case "enum": {
      const option = (def.options ?? []).find((o) => o.value === value);
      return option ? row(option.value, option.label) : null;
    }
    case "boolean":
      return typeof value === "boolean" ? row(value, value) : null;
    case "text": {
      if (typeof value !== "string") return null;
      const text = value.trim();
      return text.length > 0 && text.length <= 200 ? row(text, text) : null;
    }
  }
}

/**
 * The rows to show, in the order of the definitions. Left out: a key the category does not have (or has
 * switched off), a value of the wrong type, an enum value that is not an option. A key suggested twice counts once.
 */
export function suggestionRows(
  definitions: readonly AttributeDefinition[],
  fields: readonly SuggestedAttribute[],
): SuggestionRow[] {
  const rows: SuggestionRow[] = [];
  for (const def of definitions) {
    if (!def.isActive) continue;
    const field = fields.find((f) => f.key === def.key);
    const row = field ? rowFor(def, field.value) : null;
    if (row) rows.push(row);
  }
  return rows;
}

/** Does the form field already hold the suggested value? ("300" and "300,0" are the same number.) */
export function holdsSuggestedValue(
  row: SuggestionRow,
  current: AttributeFieldValue | undefined,
): boolean {
  if (row.type === "boolean") return current === row.formValue;
  if (typeof current !== "string" || typeof row.formValue !== "string") {
    return false;
  }
  if (row.type === "number") {
    const number = parseDecimalInput(current);
    return number !== null && number === parseDecimalInput(row.formValue);
  }
  return current.trim() === row.formValue;
}

// ───────────────────────── decisions ─────────────────────────

/** `previous` is what the field held before the suggestion was put in — "Vratite prethodnu vrijednost" restores it. */
export type SuggestionDecision =
  | { status: "accepted"; previous: AttributeFieldValue }
  | { status: "rejected" };

/** The decisions of ONE suggestion; a new request starts empty. */
export type SuggestionDecisions = {
  requestId: string | null;
  byKey: Record<string, SuggestionDecision>;
};

export const NO_DECISIONS: SuggestionDecisions = { requestId: null, byKey: {} };

export type SuggestionDecisionAction =
  | { type: "accept"; key: string; previous: AttributeFieldValue }
  | { type: "reject"; key: string }
  /** Back to an open row: after "Vratite prethodnu vrijednost" and "Vratite prijedlog". */
  | { type: "reopen"; key: string };

/** The decisions made for `requestId` — none when the state belongs to an older suggestion. */
export function decisionsFor(
  state: SuggestionDecisions,
  requestId: string,
): Record<string, SuggestionDecision> {
  return state.requestId === requestId ? state.byKey : {};
}

export function decide(
  state: SuggestionDecisions,
  requestId: string,
  action: SuggestionDecisionAction,
): SuggestionDecisions {
  const byKey = { ...decisionsFor(state, requestId) };
  switch (action.type) {
    case "accept":
      byKey[action.key] = { status: "accepted", previous: action.previous };
      break;
    case "reject":
      byKey[action.key] = { status: "rejected" };
      break;
    case "reopen":
      delete byKey[action.key];
      break;
  }
  return { requestId, byKey };
}

export type SuggestionRowState = "open" | "same" | "accepted" | "rejected";

/** A decision wins; without one, a field that already holds the value has nothing to accept. */
export function rowState(
  row: SuggestionRow,
  decision: SuggestionDecision | undefined,
  current: AttributeFieldValue | undefined,
): SuggestionRowState {
  if (decision) return decision.status;
  return holdsSuggestedValue(row, current) ? "same" : "open";
}
