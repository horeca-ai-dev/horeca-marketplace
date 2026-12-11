/**
 * Stretch S5 (S5-B1, ADR 019): request for quote — the buyer's RFQs and the invited suppliers' quotes. Contract:
 * `src/lib/schemas/rfq.ts`. Accepting a quote (it places an order and starts the card payment after the commit) is
 * `src/server/rfq/accept-quote.ts`.
 *
 * PART 1 = STUBS WITH THE FINAL SIGNATURES (issue 355), so the RFQ screens (S5-A1, S5-A2) can be built now. Nothing
 * is stored yet — the tables come with migration 0015 (part 2):
 *   - `listRfqSuppliers` is already real: the approved suppliers the buyer may invite;
 *   - `createRfq` makes the real checks (policy, input, the date window, own delivery location not archived, invited
 *     suppliers approved and not the buyer's own company) and answers the RFQ it would store, with a fresh id;
 *   - `listRfqs` answers an empty page;
 *   - `getRfq`, `closeRfq` and `submitRfqQuote` answer NotFound (no RFQ exists yet).
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { APP_TIME_ZONE } from "@/i18n/config";
import {
  type CloseRfqInput,
  type CreateRfqInput,
  type GetRfqInput,
  type ListRfqsInput,
  type RfqDetail,
  type RfqPage,
  type RfqSupplierOption,
  type SubmitRfqQuoteInput,
  RFQ_QUOTES_DUE_MAX_DAYS,
  closeRfqSchema,
  createRfqSchema,
  getRfqSchema,
  listRfqsSchema,
  submitRfqQuoteSchema,
} from "@/lib/schemas/rfq";
import { buyerLocations, orgProfiles } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { loadAgreementStates } from "./agreements";
import { Conflict, NotFound, Validation } from "./errors";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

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

/** Approved suppliers among `ids` (RLS: a buyer reads approved suppliers only), by id. */
async function loadApprovedSuppliers(tx: Tx, ids: readonly string[]) {
  if (ids.length === 0)
    return new Map<string, { name: string; taxId: string }>();
  const rows = await tx
    .select({
      id: orgProfiles.organizationId,
      name: orgProfiles.legalName,
      taxId: orgProfiles.taxId,
    })
    .from(orgProfiles)
    .where(
      and(
        inArray(orgProfiles.organizationId, [...ids]),
        eq(orgProfiles.type, "supplier"),
        eq(orgProfiles.status, "approved"),
      ),
    );
  return new Map(rows.map((r) => [r.id, { name: r.name, taxId: r.taxId }]));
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
 * STUB (part 1): answers the RFQ it would store; nothing is written.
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
  const suppliers = await loadApprovedSuppliers(tx, input.supplierOrgIds);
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

  return {
    id: randomUUID(),
    number: `RFQ-${today.slice(0, 4)}-000000`,
    title: input.title,
    description: input.description || null,
    quantity: input.quantity,
    unit: input.unit,
    quotesDueOn: input.quotesDueOn,
    status: "open",
    acceptingQuotes: true,
    buyerName: own.name,
    quoteCount: 0,
    createdAt: new Date().toISOString(),
    deliveryCity: location.city,
    deliveryLocationId: input.deliveryLocationId,
    invitedSuppliers: input.supplierOrgIds.map((orgId) => ({
      orgId,
      name: suppliers.get(orgId)!.name,
      quoted: false,
    })),
    quotes: [],
    order: null,
  };
}

/** `rfq.view`: the buyer's own RFQs, the supplier's inbox, or every RFQ (platform). STUB (part 1): empty. */
export async function listRfqs(
  tx: Tx,
  actor: Actor,
  rawInput: ListRfqsInput = {},
): Promise<RfqPage> {
  assertCan(actor, "rfq.view");
  const input = parseInput(listRfqsSchema, rawInput);
  return { items: [], total: 0, page: input.page, pageSize: input.pageSize };
}

/** `rfq.view`: one RFQ (another organization's, or one the supplier is not invited to → NotFound). STUB: NotFound. */
export async function getRfq(
  tx: Tx,
  actor: Actor,
  rawInput: GetRfqInput,
): Promise<RfqDetail> {
  assertCan(actor, "rfq.view");
  parseInput(getRfqSchema, rawInput);
  throw new NotFound();
}

/**
 * `rfq.close`: the buyer closes its own `open` RFQ (409 RFQ_CLOSED when it is closed already); its `submitted` quotes
 * become `rejected`. STUB (part 1): NotFound.
 */
export async function closeRfq(
  tx: Tx,
  actor: Actor,
  rawInput: CloseRfqInput,
): Promise<RfqDetail> {
  assertCan(actor, "rfq.close");
  parseInput(closeRfqSchema, rawInput);
  throw new NotFound();
}

/**
 * `rfqQuote.submit`: an invited supplier quotes (not invited → NotFound). 409 SUPPLIER_SUSPENDED, RFQ_CLOSED,
 * RFQ_QUOTES_DUE_PASSED, RFQ_QUOTE_ALREADY_SUBMITTED; Validation on `vatRateBps` (not a rate of
 * `settings.vat_rates_bps`) or `validUntil` (today … today + RFQ_QUOTE_VALID_MAX_DAYS). Answers the RFQ as the
 * supplier sees it. STUB (part 1): NotFound.
 */
export async function submitRfqQuote(
  tx: Tx,
  actor: Actor,
  rawInput: SubmitRfqQuoteInput,
): Promise<RfqDetail> {
  assertCan(actor, "rfqQuote.submit");
  parseInput(submitRfqQuoteSchema, rawInput);
  throw new NotFound();
}
