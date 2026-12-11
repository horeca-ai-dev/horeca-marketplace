/**
 * Stretch S5 (S5-B1, ADR 019): request for quote — the buyer's RFQs and the invited suppliers' quotes. Contract:
 * `src/lib/schemas/rfq.ts`; tables `src/server/db/schema/rfq.ts` (migration 0015). Accepting a quote (it places an
 * order and starts the card payment after the commit) is `src/server/rfq/accept-quote.ts`.
 *
 * Who sees what (the services filter, RLS repeats it — rule 6):
 *   - the buyer: its own RFQs, every invited supplier and every quote;
 *   - a supplier: only the RFQs it is invited to, no other supplier, only its own quote;
 *   - the platform: everything, read only.
 * Another organization's RFQ (or one the supplier is not invited to) → NotFound.
 *
 * Dates are ISO `YYYY-MM-DD` in Europe/Podgorica, from the database clock. A `submitted` quote past its `valid_until`
 * is shown as `expired` (never stored). Quote amounts for the RFQ's quantity come from money.ts (rule 7).
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  inArray,
  ne,
  sql,
} from "drizzle-orm";
import { APP_TIME_ZONE } from "@/i18n/config";
import type { PurchaseMode } from "@/lib/schemas/checkout";
import {
  type CloseRfqInput,
  type CreateRfqInput,
  type GetRfqInput,
  type ListRfqsInput,
  type RfqDetail,
  type RfqPage,
  type RfqQuoteState,
  type RfqQuoteView,
  type RfqSummary,
  type RfqSupplierOption,
  type SubmitRfqQuoteInput,
  RFQ_QUOTE_VALID_MAX_DAYS,
  RFQ_QUOTES_DUE_MAX_DAYS,
  closeRfqSchema,
  createRfqSchema,
  getRfqSchema,
  listRfqsSchema,
  submitRfqQuoteSchema,
} from "@/lib/schemas/rfq";
import {
  buyerLocations,
  orders,
  orgProfiles,
  rfqInvitations,
  rfqQuotes,
  rfqRequests,
} from "@/server/db/schema";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import type { Tx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import type { Actor } from "./actor";
import { loadAgreementStates } from "./agreements";
import { Conflict, NotFound, Validation } from "./errors";
import { lineAmounts } from "./money";
import { isUniqueViolation } from "./organizations";
import { assertCan } from "./policy";
import { assertSupplierNotSuspended, loadVatRatesBps } from "./products";
import { parseInput } from "./validation";

const log = getLogger("rfq");
const QUOTE_UNIQUE = "rfq_quotes_rfq_supplier_uq";

// ───────────────────────── helpers ─────────────────────────

/**
 * Today and today + `days` in Podgorica as `YYYY-MM-DD`, from the database clock (the same clock checkout and the
 * buyer prices use). ISO dates compare correctly as strings.
 */
export async function dateWindow(
  tx: Tx,
  days: number,
): Promise<{ today: string; last: string }> {
  const result = await tx.execute<{ today: string; last: string }>(
    sql`select to_char((now() at time zone ${APP_TIME_ZONE})::date, 'YYYY-MM-DD') as today,
               to_char((now() at time zone ${APP_TIME_ZONE})::date + ${days}::int, 'YYYY-MM-DD') as last`,
  );
  return result.rows[0]!;
}

/** A stored quote status as the screens show it: `submitted` past its last valid day is `expired`. */
export function quoteState(
  status: "submitted" | "accepted" | "rejected",
  validUntil: string,
  today: string,
): RfqQuoteState {
  return status === "submitted" && validUntil < today ? "expired" : status;
}

/** The RFQs the actor may see: its own (buyer), the ones it is invited to (supplier), all (platform). */
function visibleTo(tx: Tx, actor: Actor) {
  if (actor.orgType === "buyer") return eq(rfqRequests.buyerOrgId, actor.orgId);
  if (actor.orgType === "supplier") {
    return exists(
      tx
        .select({ one: sql`1` })
        .from(rfqInvitations)
        .where(
          and(
            eq(rfqInvitations.rfqId, rfqRequests.id),
            eq(rfqInvitations.supplierOrgId, actor.orgId),
          ),
        ),
    );
  }
  return undefined;
}

type RequestRow = typeof rfqRequests.$inferSelect;

function summaryOf(
  row: RequestRow,
  quoteCount: number,
  today: string,
): RfqSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    quantity: row.quantity,
    unit: row.unit,
    quotesDueOn: row.quotesDueOn,
    status: row.status,
    acceptingQuotes: row.status === "open" && row.quotesDueOn >= today,
    buyerName: row.buyerName,
    quoteCount,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Quotes per RFQ the actor may count: all of them, or only its own for a supplier. */
async function quoteCounts(
  tx: Tx,
  actor: Actor,
  rfqIds: string[],
): Promise<Map<string, number>> {
  if (rfqIds.length === 0) return new Map();
  const rows = await tx
    .select({ rfqId: rfqQuotes.rfqId, n: count() })
    .from(rfqQuotes)
    .where(
      and(
        inArray(rfqQuotes.rfqId, rfqIds),
        actor.orgType === "supplier"
          ? eq(rfqQuotes.supplierOrgId, actor.orgId)
          : undefined,
      ),
    )
    .groupBy(rfqQuotes.rfqId);
  return new Map(rows.map((r) => [r.rfqId, r.n]));
}

/** One RFQ the actor may see, or NotFound. `forUpdate` locks it (only the buyer may: it is the one that updates). */
async function loadVisible(
  tx: Tx,
  actor: Actor,
  rfqId: string,
  forUpdate = false,
): Promise<RequestRow> {
  const query = tx
    .select()
    .from(rfqRequests)
    .where(and(eq(rfqRequests.id, rfqId), visibleTo(tx, actor)));
  const [row] = forUpdate ? await query.for("update") : await query;
  if (!row) throw new NotFound();
  return row;
}

/** The detail as the actor sees it (see the file header). */
async function detailOf(
  tx: Tx,
  actor: Actor,
  row: RequestRow,
): Promise<RfqDetail> {
  const { today } = await dateWindow(tx, 0);
  const isSupplier = actor.orgType === "supplier";

  const invitations = await tx
    .select({
      orgId: rfqInvitations.supplierOrgId,
      name: rfqInvitations.supplierName,
    })
    .from(rfqInvitations)
    .where(eq(rfqInvitations.rfqId, row.id))
    .orderBy(asc(rfqInvitations.supplierName));
  const names = new Map(invitations.map((i) => [i.orgId, i.name]));

  const quoteRows = await tx
    .select()
    .from(rfqQuotes)
    .where(
      and(
        eq(rfqQuotes.rfqId, row.id),
        isSupplier ? eq(rfqQuotes.supplierOrgId, actor.orgId) : undefined,
      ),
    )
    .orderBy(asc(rfqQuotes.createdAt), asc(rfqQuotes.id));

  // `direct` is offered only to the buyer, only under an active contract with the quote's supplier (today).
  const contracts =
    actor.orgType === "buyer" && quoteRows.length > 0
      ? await loadAgreementStates(
          tx,
          actor.orgId,
          quoteRows.map((q) => q.supplierOrgId),
        )
      : new Map();

  const quotes = quoteRows.map((q): RfqQuoteView => {
    const state = quoteState(q.status, q.validUntil, today);
    const acceptable =
      actor.orgType === "buyer" &&
      row.status === "open" &&
      state === "submitted";
    const acceptModes: PurchaseMode[] = !acceptable
      ? []
      : contracts.get(q.supplierOrgId)?.status === "active"
        ? ["direct", "platform"]
        : ["platform"];
    return {
      id: q.id,
      rfqId: q.rfqId,
      supplierOrgId: q.supplierOrgId,
      supplierName: names.get(q.supplierOrgId) ?? "",
      unitPriceCents: q.unitPriceCents,
      vatRateBps: q.vatRateBps,
      quantity: row.quantity,
      ...lineAmounts({
        unitPriceCents: q.unitPriceCents,
        quantity: row.quantity,
        vatRateBps: q.vatRateBps,
      }),
      leadTimeDays: q.leadTimeDays,
      validUntil: q.validUntil,
      note: q.note,
      state,
      submittedAt: q.createdAt.toISOString(),
      acceptModes,
    };
  });

  const quoted = new Set(quoteRows.map((q) => q.supplierOrgId));
  const accepted = quoteRows.find((q) => q.status === "accepted");
  const [order] =
    accepted && !isSupplier
      ? await tx
          .select({ id: orders.id, number: orders.number })
          .from(orders)
          .where(eq(orders.rfqQuoteId, accepted.id))
      : [];

  return {
    ...summaryOf(row, quoteRows.length, today),
    description: row.description,
    deliveryCity: row.deliveryCity,
    deliveryLocationId: isSupplier ? null : row.deliveryLocationId,
    invitedSuppliers: isSupplier
      ? []
      : invitations.map((i) => ({ ...i, quoted: quoted.has(i.orgId) })),
    quotes,
    order: order ?? null,
  };
}

async function loadOwnProfile(tx: Tx, actor: Actor) {
  const [own] = await tx
    .select({ name: orgProfiles.legalName, taxId: orgProfiles.taxId })
    .from(orgProfiles)
    .where(eq(orgProfiles.organizationId, actor.orgId));
  if (!own) throw new NotFound();
  return own;
}

// ───────────────────────── services ─────────────────────────

/**
 * `rfq.create` (the picker of the RFQ form): approved suppliers the buyer may invite, by name — never one of the
 * buyer's own company (same tax ID, decision 3). `hasActiveContract` tells the screen whether `direct` will be
 * possible.
 */
export async function listRfqSuppliers(
  tx: Tx,
  actor: Actor,
): Promise<RfqSupplierOption[]> {
  assertCan(actor, "rfq.create");
  const own = await loadOwnProfile(tx, actor);
  const rows = await tx
    .select({ orgId: orgProfiles.organizationId, name: orgProfiles.legalName })
    .from(orgProfiles)
    .where(
      and(
        eq(orgProfiles.type, "supplier"),
        eq(orgProfiles.status, "approved"),
        ne(orgProfiles.taxId, own.taxId),
      ),
    )
    .orderBy(asc(orgProfiles.legalName), asc(orgProfiles.organizationId));
  const contracts = await loadAgreementStates(
    tx,
    actor.orgId,
    rows.map((r) => r.orgId),
  );
  return rows.map((r) => ({
    ...r,
    hasActiveContract: contracts.get(r.orgId)?.status === "active",
  }));
}

/**
 * `rfq.create`: the buyer sends an RFQ to the suppliers it names.
 *   - `quotesDueOn` today … today + RFQ_QUOTES_DUE_MAX_DAYS, else Validation on `quotesDueOn`;
 *   - the delivery location is the buyer's own (else NotFound) and not archived (409 DELIVERY_LOCATION_ARCHIVED);
 *   - every supplier is approved (else Validation on `supplierOrgIds`) and not the buyer's own company (409
 *     SAME_COMPANY).
 * The buyer's name, the city and each supplier's name are copied (ADR 019).
 */
export async function createRfq(
  tx: Tx,
  actor: Actor,
  rawInput: CreateRfqInput,
): Promise<RfqDetail> {
  assertCan(actor, "rfq.create");
  const input = parseInput(createRfqSchema, rawInput);

  const { today, last } = await dateWindow(tx, RFQ_QUOTES_DUE_MAX_DAYS);
  if (input.quotesDueOn < today || input.quotesDueOn > last) {
    throw new Validation(undefined, {
      quotesDueOn: [
        `The last day for quotes must be between ${today} and ${last}.`,
      ],
    });
  }

  const [location] = await tx
    .select({
      city: buyerLocations.city,
      archivedAt: buyerLocations.archivedAt,
    })
    .from(buyerLocations)
    .where(
      and(
        eq(buyerLocations.id, input.deliveryLocationId),
        eq(buyerLocations.organizationId, actor.orgId),
      ),
    );
  if (!location) throw new NotFound();
  if (location.archivedAt !== null) {
    throw new Conflict("This delivery location was archived.", {
      reason: "DELIVERY_LOCATION_ARCHIVED",
    });
  }

  const own = await loadOwnProfile(tx, actor);
  const suppliers = new Map(
    (
      await tx
        .select({
          id: orgProfiles.organizationId,
          name: orgProfiles.legalName,
          taxId: orgProfiles.taxId,
        })
        .from(orgProfiles)
        .where(
          and(
            inArray(orgProfiles.organizationId, input.supplierOrgIds),
            eq(orgProfiles.type, "supplier"),
            eq(orgProfiles.status, "approved"),
          ),
        )
    ).map((s) => [s.id, s]),
  );
  if (input.supplierOrgIds.some((id) => !suppliers.has(id))) {
    throw new Validation(undefined, {
      supplierOrgIds: ["A named supplier does not exist or is not approved."],
    });
  }
  if ([...suppliers.values()].some((s) => s.taxId === own.taxId)) {
    throw new Conflict("You cannot ask your own company for a quote.", {
      reason: "SAME_COMPANY",
    });
  }

  const numbered = await tx.execute<{ number: string }>(
    sql`select 'RFQ-' || extract(year from now() at time zone ${APP_TIME_ZONE})::int || '-' ||
               lpad(nextval('rfq_number_seq')::text, 6, '0') as number`,
  );
  // Every column named explicitly — never spread input into an insert (rule 13).
  const [row] = await tx
    .insert(rfqRequests)
    .values({
      number: numbered.rows[0]!.number,
      buyerOrgId: actor.orgId,
      createdByUserId: actor.userId,
      buyerName: own.name,
      deliveryLocationId: input.deliveryLocationId,
      deliveryCity: location.city,
      title: input.title,
      description: input.description || null,
      quantity: input.quantity,
      unit: input.unit,
      quotesDueOn: input.quotesDueOn,
    })
    .returning();
  await tx.insert(rfqInvitations).values(
    input.supplierOrgIds.map((supplierOrgId) => ({
      rfqId: row!.id,
      supplierOrgId,
      buyerOrgId: actor.orgId,
      supplierName: suppliers.get(supplierOrgId)!.name,
    })),
  );
  return detailOf(tx, actor, row!);
}

/** `rfq.view`: the buyer's own RFQs, the supplier's inbox, or every RFQ (platform) — newest first, one page. */
export async function listRfqs(
  tx: Tx,
  actor: Actor,
  rawInput: ListRfqsInput = {},
): Promise<RfqPage> {
  assertCan(actor, "rfq.view");
  const input = parseInput(listRfqsSchema, rawInput);
  const where = and(
    visibleTo(tx, actor),
    input.status ? eq(rfqRequests.status, input.status) : undefined,
  );
  const [total] = await tx
    .select({ n: count() })
    .from(rfqRequests)
    .where(where);
  const rows = warnIfEmptyRead(
    log,
    actor,
    "rfq.list",
    await tx
      .select()
      .from(rfqRequests)
      .where(where)
      .orderBy(desc(rfqRequests.createdAt), desc(rfqRequests.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
  );
  const { today } = await dateWindow(tx, 0);
  const counts = await quoteCounts(
    tx,
    actor,
    rows.map((r) => r.id),
  );
  return {
    items: rows.map((r) => summaryOf(r, counts.get(r.id) ?? 0, today)),
    total: total?.n ?? 0,
    page: input.page,
    pageSize: input.pageSize,
  };
}

/** `rfq.view`: one RFQ (another organization's, or one the supplier is not invited to → NotFound). */
export async function getRfq(
  tx: Tx,
  actor: Actor,
  rawInput: GetRfqInput,
): Promise<RfqDetail> {
  assertCan(actor, "rfq.view");
  const input = parseInput(getRfqSchema, rawInput);
  return detailOf(tx, actor, await loadVisible(tx, actor, input.rfqId));
}

/**
 * `rfq.close`: the buyer closes its own `open` RFQ (409 RFQ_CLOSED when it is closed already); its `submitted` quotes
 * become `rejected`. Answers the closed RFQ.
 */
export async function closeRfq(
  tx: Tx,
  actor: Actor,
  rawInput: CloseRfqInput,
): Promise<RfqDetail> {
  assertCan(actor, "rfq.close");
  const input = parseInput(closeRfqSchema, rawInput);
  const row = await loadVisible(tx, actor, input.rfqId, true);
  if (row.status !== "open") {
    throw new Conflict("This request for quote is closed already.", {
      reason: "RFQ_CLOSED",
    });
  }
  const now = new Date();
  const [closed] = await tx
    .update(rfqRequests)
    .set({ status: "closed", closedAt: now })
    .where(eq(rfqRequests.id, row.id))
    .returning();
  await tx
    .update(rfqQuotes)
    .set({ status: "rejected", decidedAt: now })
    .where(and(eq(rfqQuotes.rfqId, row.id), eq(rfqQuotes.status, "submitted")));
  return detailOf(tx, actor, closed!);
}

/**
 * `rfqQuote.submit`: an invited supplier quotes (not invited → NotFound). 409 SUPPLIER_SUSPENDED, RFQ_CLOSED,
 * RFQ_QUOTES_DUE_PASSED, RFQ_QUOTE_ALREADY_SUBMITTED; Validation on `vatRateBps` (not a rate of
 * `settings.vat_rates_bps`) or `validUntil` (today … today + RFQ_QUOTE_VALID_MAX_DAYS). Answers the RFQ as the
 * supplier sees it.
 */
export async function submitRfqQuote(
  tx: Tx,
  actor: Actor,
  rawInput: SubmitRfqQuoteInput,
): Promise<RfqDetail> {
  assertCan(actor, "rfqQuote.submit");
  const input = parseInput(submitRfqQuoteSchema, rawInput);
  const row = await loadVisible(tx, actor, input.rfqId);
  await assertSupplierNotSuspended(tx, actor);

  const { today, last } = await dateWindow(tx, RFQ_QUOTE_VALID_MAX_DAYS);
  if (row.status !== "open") {
    throw new Conflict("This request for quote is closed.", {
      reason: "RFQ_CLOSED",
    });
  }
  if (row.quotesDueOn < today) {
    throw new Conflict("The last day for quotes has passed.", {
      reason: "RFQ_QUOTES_DUE_PASSED",
    });
  }
  const alreadyQuoted = () =>
    new Conflict("You have already sent a quote for this request.", {
      reason: "RFQ_QUOTE_ALREADY_SUBMITTED",
    });
  const [existing] = await tx
    .select({ id: rfqQuotes.id })
    .from(rfqQuotes)
    .where(
      and(
        eq(rfqQuotes.rfqId, row.id),
        eq(rfqQuotes.supplierOrgId, actor.orgId),
      ),
    );
  if (existing) throw alreadyQuoted();

  const fieldErrors: Record<string, string[]> = {};
  if (!(await loadVatRatesBps(tx)).includes(input.vatRateBps)) {
    fieldErrors.vatRateBps = ["Not one of the platform's VAT rates."];
  }
  if (input.validUntil < today || input.validUntil > last) {
    fieldErrors.validUntil = [
      `The quote must be valid until a day between ${today} and ${last}.`,
    ];
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new Validation(undefined, fieldErrors);
  }

  try {
    await tx.insert(rfqQuotes).values({
      rfqId: row.id,
      supplierOrgId: actor.orgId,
      buyerOrgId: row.buyerOrgId,
      unitPriceCents: input.unitPriceCents,
      vatRateBps: input.vatRateBps,
      leadTimeDays: input.leadTimeDays,
      validUntil: input.validUntil,
      note: input.note || null,
    });
  } catch (error) {
    // The same supplier quoted in another tab between the check above and here.
    if (isUniqueViolation(error, QUOTE_UNIQUE)) throw alreadyQuoted();
    throw error;
  }
  return detailOf(tx, actor, row);
}
