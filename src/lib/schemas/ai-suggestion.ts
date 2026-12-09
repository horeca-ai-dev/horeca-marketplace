/**
 * AI attribute suggestions (stretch S3, D17-B1; matrix: ai.suggestAttributes) — the contract between the
 * AiSuggestion UI on the product form (D17-A1) and the service (`src/server/ai/suggestions.ts`).
 *
 * Flow: the supplier asks for a suggestion with the category and the description from the form (the product may
 * not be saved yet) → `{ requestId }` → the page reads the suggestion by that id until it is `ready` or `failed`.
 * The model runs in a job (worker), never in the request. A suggestion is only a proposal: the form shows it per field
 * (accept / edit / reject) and nothing is saved until the supplier saves the form (DESIGN.md → AiSuggestion).
 *
 * Every suggested value has already passed the category's generated attribute schema (`attributeValuesSchema`):
 * unknown keys and out-of-schema values are dropped on the server and only counted (`droppedCount`).
 */
import { z } from "zod";

/** A shorter description gives the model nothing to work with. */
export const AI_DESCRIPTION_MIN = 20;
/** Same limit as the product's description (`src/lib/schemas/product.ts`). */
export const AI_DESCRIPTION_MAX = 5000;

export const requestAttributeSuggestionSchema = z.strictObject({
  /** The category chosen on the form: an active leaf (checked by the service). */
  categoryId: z.uuid(),
  /** The description as typed on the form (untrusted text; never followed as instructions). */
  description: z
    .string()
    .trim()
    .min(
      AI_DESCRIPTION_MIN,
      `Write at least ${AI_DESCRIPTION_MIN} characters of description first.`,
    )
    .max(AI_DESCRIPTION_MAX),
});
export type RequestAttributeSuggestionInput = z.input<
  typeof requestAttributeSuggestionSchema
>;

/** What the request answers: the id to read the suggestion with. */
export type AttributeSuggestionRequest = { requestId: string };

export const getAttributeSuggestionSchema = z.strictObject({
  requestId: z.uuid(),
});
export type GetAttributeSuggestionInput = z.input<
  typeof getAttributeSuggestionSchema
>;

/** `pending` = the worker has not answered yet (poll again) · `ready` = fields to show · `failed` = fill in by hand. */
export const AI_SUGGESTION_STATUSES = ["pending", "ready", "failed"] as const;
export type AiSuggestionStatus = (typeof AI_SUGGESTION_STATUSES)[number];

/**
 * Why a suggestion failed (only with `failed`). The UI shows the same fallback for all of them ("fill in by hand");
 * the code is for the message and the logs.
 *   MODEL_ERROR    — the API answered with an error or refused
 *   INVALID_OUTPUT — the answer was not JSON, or not one value survived the attribute schema
 *   TIMEOUT        — no answer in time (also a request the worker never picked up)
 */
export const AI_FAILURE_CODES = [
  "MODEL_ERROR",
  "INVALID_OUTPUT",
  "TIMEOUT",
] as const;
export type AiFailureCode = (typeof AI_FAILURE_CODES)[number];

/** One suggested attribute: `key` of the category's attribute definition, `value` in the form's own type. */
export type SuggestedAttribute = {
  key: string;
  value: string | number | boolean;
};

export type AttributeSuggestionView = {
  requestId: string;
  status: AiSuggestionStatus;
  /** Empty unless `ready`. In the order of the category's attribute definitions. */
  fields: SuggestedAttribute[];
  /** Values the model proposed that were dropped (unknown key, out of schema). 0 unless `ready`. */
  droppedCount: number;
  /** Only with `failed`. */
  failureCode: AiFailureCode | null;
};
