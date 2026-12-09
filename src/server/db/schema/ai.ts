/**
 * AI requests (stretch S3, D17-B1 part 2; migration 0012) — the ONE small usage table of the AI features
 * (docs/specification/permissions.md §5): every call to the AI API is one row.
 *
 * The row is both
 *   - the usage record the limits count: requests per supplier in the last hour, cost per calendar day, and
 *   - the suggestion the product form polls for: `pending` → `ready` (result) | `failed` (failure code).
 *
 * `input_text` is the description the worker sends to the model (personal data already removed); the worker clears it
 * when the request finishes, so descriptions are not kept. Cost is in micro-US-dollars (the API bills USD; integer,
 * rounded up) — it is not money of the platform, so it does not go through money.ts.
 *
 * Owner org type · RLS (policies in migration 0012):
 *   ai_requests  supplier · read: own supplier_org_id; platform read. The web login inserts a `pending` row for its
 *     own organization and user (column grants: it cannot set status, result or cost) and never updates. The worker
 *     reads all and updates only the result columns. Nobody deletes. The platform-wide day total comes from the
 *     SECURITY DEFINER function `app.ai_cost_today_micro_usd()` (a supplier cannot read other suppliers' rows).
 */
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { AI_FAILURE_CODES } from "@/lib/schemas/ai-suggestion";
import { organization, user } from "./auth";
import { categories } from "./catalogue";

/** What the request is for. S4 (natural-language search) adds its own kind. */
export const aiRequestKind = pgEnum("ai_request_kind", [
  "attribute_suggestion",
]);
export const aiRequestStatus = pgEnum("ai_request_status", [
  "pending",
  "ready",
  "failed",
]);
/** The contract's codes (src/lib/schemas/ai-suggestion.ts), so the two cannot drift. */
export const aiFailureCode = pgEnum("ai_failure_code", AI_FAILURE_CODES);

export const aiRequests = pgTable(
  "ai_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    supplierOrgId: text("supplier_org_id")
      .notNull()
      .references(() => organization.id),
    requestedByUserId: text("requested_by_user_id")
      .notNull()
      .references(() => user.id),
    kind: aiRequestKind("kind").notNull(),
    /** The category whose attribute definitions the suggestion follows. */
    categoryId: uuid("category_id").references(() => categories.id),
    /** Sent to the model; NULL after the request finished. */
    inputText: text("input_text"),
    status: aiRequestStatus("status").notNull().default("pending"),
    failureCode: aiFailureCode("failure_code"),
    /** `ready` only: `{ fields: { key, value }[], droppedCount }`, already checked against the attribute schema. */
    result: jsonb("result"),
    /** The model that answered (may differ from ANTHROPIC_MODEL after a server-side fallback). */
    model: text("model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    // The hourly limit counts one supplier's recent rows; the day total sums every row since midnight.
    index("ai_requests_supplier_created_idx").on(t.supplierOrgId, t.createdAt),
    index("ai_requests_created_idx").on(t.createdAt),
    check(
      "ai_requests_usage_not_negative",
      sql`${t.inputTokens} >= 0 AND ${t.outputTokens} >= 0 AND ${t.costMicroUsd} >= 0`,
    ),
    // The status and its fields agree: a result exactly when ready, a failure code exactly when failed, a finish time
    // exactly when not pending (and then the description is gone).
    check(
      "ai_requests_status_fields",
      sql`(${t.status} = 'ready') = (${t.result} IS NOT NULL)
          AND (${t.status} = 'failed') = (${t.failureCode} IS NOT NULL)
          AND (${t.status} = 'pending') = (${t.finishedAt} IS NULL)
          AND (${t.status} = 'pending' OR ${t.inputText} IS NULL)`,
    ),
  ],
);
