/**
 * Contract services (matrix: agreement.request / .accept / .reject / .end / .view) — D8-B4, decision 012 §3.
 *
 * Lifecycle: `requested` → `active` | `rejected`; `active` → `ended`. The buyer asks, a member of the supplier
 * decides, the OWNER of either side ends an active contract. At most one `requested` or `active` contract per
 * buyer and supplier (partial unique index `supplier_agreements_one_open_uq`).
 *
 * Every status change goes through `transitionAgreement`, which asks the one table in
 * `src/lib/agreements/agreement-machine.ts` (MR-B4, CLAUDE.md rule 10).
 *
 * Two layers, as everywhere: these functions check the policy, the ownership and the status and answer with the
 * matrix's errors (another organization's contract → NotFound, wrong status → Conflict); the database checks the
 * same again — the insert policy (only `requested`, only with an approved supplier), the column grant and the guard
 * trigger `app.supplier_agreements_guard` (legal transitions; `decided_by_user_id` must be the acting user).
 *
 * E-mails (012 §3: request → supplier, decision → buyer) are `email.send` jobs enqueued in the SAME transaction,
 * so they exist exactly when the change commits. The job carries the contract id only; the worker reads the rest.
 * Ending a contract sends nothing (012 asks for no e-mail there).
 *
 * Every function is `(tx, actor, input)` and runs inside the caller's transaction (withTx(actor)).
 */
import {
  acceptAgreementSchema,
  endAgreementSchema,
  getAgreementSchema,
  listAgreementsSchema,
  rejectAgreementSchema,
  requestAgreementSchema,
  type AcceptAgreementInput,
  type AgreementPage,
  type AgreementRecord,
  type AgreementState,
  type EndAgreementInput,
  type GetAgreementInput,
  type ListAgreementsInput,
  type RejectAgreementInput,
  type RequestAgreementInput,
} from "@/lib/schemas/agreement";
import {
  nextAgreementStatus,
  type AgreementEvent,
} from "@/lib/agreements/agreement-machine";
import { and, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import { orgProfiles, supplierAgreements } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { getLogger } from "@/server/logger";
import type { Actor } from "./actor";
import { Conflict, NotFound } from "./errors";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const log = getLogger("agreements");

const ONE_OPEN = "supplier_agreements_one_open_uq";

/**
 * A buyer's standing with each of these suppliers (D8-B1, used by the cart): the open contract (`requested` or
 * `active`; the database allows at most one per pair) or `none`. Read through RLS as the caller's actor.
 */
export async function loadAgreementStates(
  tx: Tx,
  buyerOrgId: string,
  supplierOrgIds: readonly string[],
): Promise<Map<string, AgreementState>> {
  const states = new Map<string, AgreementState>(
    supplierOrgIds.map((id) => [id, { status: "none" }]),
  );
  if (supplierOrgIds.length === 0) return states;
  const rows = await tx
    .select({
      id: supplierAgreements.id,
      supplierOrgId: supplierAgreements.supplierOrgId,
      status: supplierAgreements.status,
      paymentTermDays: supplierAgreements.paymentTermDays,
    })
    .from(supplierAgreements)
    .where(
      and(
        eq(supplierAgreements.buyerOrgId, buyerOrgId),
        inArray(supplierAgreements.supplierOrgId, [...supplierOrgIds]),
        inArray(supplierAgreements.status, ["requested", "active"]),
      ),
    );
  for (const row of rows) {
    states.set(
      row.supplierOrgId,
      row.status === "active"
        ? {
            status: "active",
            agreementId: row.id,
            paymentTermDays: row.paymentTermDays,
          }
        : { status: "requested", agreementId: row.id },
    );
  }
  return states;
}

/** The buyer's standing with one supplier (for the supplier page; the cart carries it per group). Not a buyer → none. */
export async function getAgreementWith(
  tx: Tx,
  actor: Actor,
  supplierOrgId: string,
): Promise<AgreementState> {
  assertCan(actor, "agreement.view");
  if (actor.orgType !== "buyer") return { status: "none" };
  const states = await loadAgreementStates(tx, actor.orgId, [supplierOrgId]);
  return states.get(supplierOrgId) ?? { status: "none" };
}

// ───────────────────────── reads ─────────────────────────

const buyerProfile = alias(orgProfiles, "buyer_profile");
const supplierProfile = alias(orgProfiles, "supplier_profile");

/** One contract with both company names. The names are readable to both parties (migration 0009) and to the platform. */
function selectRecords(tx: Tx) {
  return tx
    .select({
      id: supplierAgreements.id,
      buyerOrgId: supplierAgreements.buyerOrgId,
      buyerName: buyerProfile.legalName,
      supplierOrgId: supplierAgreements.supplierOrgId,
      supplierName: supplierProfile.legalName,
      status: supplierAgreements.status,
      paymentTermDays: supplierAgreements.paymentTermDays,
      buyerNote: supplierAgreements.buyerNote,
      supplierNote: supplierAgreements.supplierNote,
      requestedAt: supplierAgreements.requestedAt,
      decidedAt: supplierAgreements.decidedAt,
      endedAt: supplierAgreements.endedAt,
    })
    .from(supplierAgreements)
    .leftJoin(
      buyerProfile,
      eq(buyerProfile.organizationId, supplierAgreements.buyerOrgId),
    )
    .leftJoin(
      supplierProfile,
      eq(supplierProfile.organizationId, supplierAgreements.supplierOrgId),
    );
}

type RecordRow = Awaited<ReturnType<typeof selectRecords>>[number];

function toRecord(row: RecordRow): AgreementRecord {
  return {
    ...row,
    buyerName: row.buyerName ?? "",
    supplierName: row.supplierName ?? "",
    requestedAt: row.requestedAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
  };
}

async function loadRecord(tx: Tx, id: string): Promise<AgreementRecord> {
  const [row] = await selectRecords(tx).where(eq(supplierAgreements.id, id));
  if (!row) throw new NotFound();
  return toRecord(row);
}

/** The actor's side of a contract: a buyer sees its own requests, a supplier the ones addressed to it, the platform all. */
function ownSide(actor: Actor): SQL | undefined {
  if (actor.orgType === "buyer")
    return eq(supplierAgreements.buyerOrgId, actor.orgId);
  if (actor.orgType === "supplier")
    return eq(supplierAgreements.supplierOrgId, actor.orgId);
  return undefined;
}

/** The actor's own contracts, as the buyer or as the supplier (the platform reads all), newest request first. */
export async function listAgreements(
  tx: Tx,
  actor: Actor,
  rawInput: ListAgreementsInput = {},
): Promise<AgreementPage> {
  assertCan(actor, "agreement.view");
  const input = parseInput(listAgreementsSchema, rawInput);
  const where = and(
    ownSide(actor),
    input.status ? eq(supplierAgreements.status, input.status) : undefined,
  );
  const [total] = await tx
    .select({ n: count() })
    .from(supplierAgreements)
    .where(where);
  const rows = warnIfEmptyRead(
    log,
    actor,
    "agreements.list",
    await selectRecords(tx)
      .where(where)
      .orderBy(
        desc(supplierAgreements.requestedAt),
        desc(supplierAgreements.id),
      )
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
  );
  return {
    items: rows.map(toRecord),
    total: total?.n ?? 0,
    page: input.page,
    pageSize: input.pageSize,
  };
}

/**
 * One of the actor's own contracts (the platform: any), for the side panel of D12-A3. A malformed id is "no such
 * contract" (404), like getOrder — not a Validation error page; another organization's contract is NotFound too.
 */
export async function getAgreement(
  tx: Tx,
  actor: Actor,
  rawInput: GetAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.view");
  const parsed = getAgreementSchema.safeParse(rawInput);
  if (!parsed.success) throw new NotFound();
  const [row] = await selectRecords(tx).where(
    and(eq(supplierAgreements.id, parsed.data.agreementId), ownSide(actor)),
  );
  if (!row) throw new NotFound();
  return toRecord(row);
}

// ───────────────────────── writes ─────────────────────────

/** The buyer asks a supplier for a contract (status `requested`); the supplier gets an e-mail. */
export async function requestAgreement(
  tx: Tx,
  actor: Actor,
  rawInput: RequestAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.request");
  const input = parseInput(requestAgreementSchema, rawInput);

  // Only an approved supplier (the insert policy says it again). A pending, suspended or unknown one, or a
  // buyer's id, is "not found" — the buyer cannot tell them apart.
  const [supplier] = await tx
    .select({ id: orgProfiles.organizationId })
    .from(orgProfiles)
    .where(
      and(
        eq(orgProfiles.organizationId, input.supplierOrgId),
        eq(orgProfiles.type, "supplier"),
        eq(orgProfiles.status, "approved"),
      ),
    );
  if (!supplier) throw new NotFound();

  const [open] = await tx
    .select({ id: supplierAgreements.id })
    .from(supplierAgreements)
    .where(
      and(
        eq(supplierAgreements.buyerOrgId, actor.orgId),
        eq(supplierAgreements.supplierOrgId, supplier.id),
        inArray(supplierAgreements.status, ["requested", "active"]),
      ),
    );
  if (open) throw alreadyOpen();

  let id: string;
  try {
    const [row] = await tx
      .insert(supplierAgreements)
      .values({
        buyerOrgId: actor.orgId,
        supplierOrgId: supplier.id,
        buyerNote: input.buyerNote,
        requestedByUserId: actor.userId,
      })
      .returning({ id: supplierAgreements.id });
    id = row!.id;
  } catch (error) {
    // Two requests at the same moment: the second one hits the partial unique index.
    if (isUniqueViolation(error, ONE_OPEN)) throw alreadyOpen();
    throw error;
  }

  await enqueue(tx, "email.send", { template: "agreement-requested", id });
  return loadRecord(tx, id);
}

/** The supplier accepts a requested contract (→ `active`); the buyer gets an e-mail. */
export async function acceptAgreement(
  tx: Tx,
  actor: Actor,
  rawInput: AcceptAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.accept");
  const input = parseInput(acceptAgreementSchema, rawInput);
  return decide(tx, actor, input.agreementId, "accept", {
    paymentTermDays: input.paymentTermDays ?? null,
    supplierNote: input.supplierNote,
  });
}

/** The supplier rejects a requested contract (→ `rejected`); the buyer gets an e-mail. */
export async function rejectAgreement(
  tx: Tx,
  actor: Actor,
  rawInput: RejectAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.reject");
  const input = parseInput(rejectAgreementSchema, rawInput);
  return decide(tx, actor, input.agreementId, "reject", {
    paymentTermDays: null,
    supplierNote: input.supplierNote,
  });
}

/** The owner of either side ends an active contract (→ `ended`). No e-mail. */
export async function endAgreement(
  tx: Tx,
  actor: Actor,
  rawInput: EndAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.end");
  const input = parseInput(endAgreementSchema, rawInput);
  await transitionAgreement(tx, actor, input.agreementId, "end", {
    endedAt: sql`now()`,
  });
  return loadRecord(tx, input.agreementId);
}

/** accept / reject: the supplier's decision on a `requested` contract, made in the acting user's name. */
async function decide(
  tx: Tx,
  actor: Actor,
  agreementId: string,
  event: "accept" | "reject",
  decision: { paymentTermDays: number | null; supplierNote: string | null },
): Promise<AgreementRecord> {
  await transitionAgreement(tx, actor, agreementId, event, {
    ...decision,
    decidedByUserId: actor.userId,
    decidedAt: sql`now()`,
  });
  await enqueue(tx, "email.send", {
    template: "agreement-decided",
    id: agreementId,
  });
  return loadRecord(tx, agreementId);
}

/** The columns a change writes besides the status (which only the table decides). */
type ChangeColumns = {
  paymentTermDays?: number | null;
  supplierNote?: string | null;
  decidedByUserId?: string;
  decidedAt?: SQL;
  endedAt?: SQL;
};

/**
 * Every status change of a contract (accept, reject, end) — the one place that asks the table (CLAUDE.md rule 10,
 * `src/lib/agreements/agreement-machine.ts`). Locks the actor's own contract (`FOR UPDATE`: two clicks at once are
 * decided one after the other, and the second one sees the first one's status). Another organization's contract, or
 * none → NotFound; a change the table refuses from this status → Conflict. Then writes the status the table answered,
 * together with the change's own columns.
 */
async function transitionAgreement(
  tx: Tx,
  actor: Actor,
  agreementId: string,
  event: AgreementEvent,
  columns: ChangeColumns,
): Promise<void> {
  const [row] = await tx
    .select({ status: supplierAgreements.status })
    .from(supplierAgreements)
    .where(and(eq(supplierAgreements.id, agreementId), ownSide(actor)))
    .for("update");
  if (!row) throw new NotFound();
  const step = nextAgreementStatus(row.status, event, actor.orgType);
  if (!step.ok) {
    throw new Conflict(
      "The contract has changed its status in the meantime. Reload the page and try again.",
      { reason: step.reason },
    );
  }
  await tx
    .update(supplierAgreements)
    .set({ ...columns, status: step.to })
    .where(eq(supplierAgreements.id, agreementId));
}

const alreadyOpen = () =>
  new Conflict(
    "You already have a contract or a pending request with this supplier.",
    { reason: "AGREEMENT_ALREADY_OPEN" },
  );

/** Postgres unique_violation (23505) on the given constraint; Drizzle wraps the driver error in `cause`. */
function isUniqueViolation(error: unknown, constraint: string): boolean {
  const cause = (
    error as { cause?: { code?: string; constraint?: string } } | null
  )?.cause;
  return cause?.code === "23505" && cause.constraint === constraint;
}
