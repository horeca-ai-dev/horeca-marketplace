/**
 * Contract services (matrix: agreement.request / .accept / .reject / .end / .view) — D8-B4, decision 012 §3.
 *
 * D8-B1a: the final signatures with STUB bodies, so the cart screen (D8-A1) and the contract screens (D9-A3) can be
 * written now. `getAgreementWith` / `loadAgreementStates` are real since D8-B1 (the cart needs them); `listAgreements`
 * answers an empty page and the writes throw "not implemented" until D8-B4 (state changes guarded by the database
 * trigger, e-mails to the supplier and the buyer).
 * Every function is `(tx, actor, input)` and runs inside the caller's transaction (withTx(actor)).
 */
import {
  acceptAgreementSchema,
  endAgreementSchema,
  listAgreementsSchema,
  rejectAgreementSchema,
  requestAgreementSchema,
  type AcceptAgreementInput,
  type AgreementPage,
  type AgreementRecord,
  type AgreementState,
  type EndAgreementInput,
  type ListAgreementsInput,
  type RejectAgreementInput,
  type RequestAgreementInput,
} from "@/lib/schemas/agreement";
import { and, eq, inArray } from "drizzle-orm";
import { supplierAgreements } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const notImplemented = (name: string) =>
  new Error(`${name} is not implemented yet (D8-B4)`);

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

/** The actor's own contracts, as the buyer or as the supplier (the platform reads all). */
export async function listAgreements(
  _tx: Tx,
  actor: Actor,
  rawInput: ListAgreementsInput = {},
): Promise<AgreementPage> {
  assertCan(actor, "agreement.view");
  const input = parseInput(listAgreementsSchema, rawInput);
  return { items: [], total: 0, page: input.page, pageSize: input.pageSize };
}

/** The buyer asks a supplier for a contract (status `requested`). */
export async function requestAgreement(
  _tx: Tx,
  actor: Actor,
  rawInput: RequestAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.request");
  parseInput(requestAgreementSchema, rawInput);
  throw notImplemented("requestAgreement");
}

/** The supplier accepts a requested contract (→ `active`). */
export async function acceptAgreement(
  _tx: Tx,
  actor: Actor,
  rawInput: AcceptAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.accept");
  parseInput(acceptAgreementSchema, rawInput);
  throw notImplemented("acceptAgreement");
}

/** The supplier rejects a requested contract (→ `rejected`). */
export async function rejectAgreement(
  _tx: Tx,
  actor: Actor,
  rawInput: RejectAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.reject");
  parseInput(rejectAgreementSchema, rawInput);
  throw notImplemented("rejectAgreement");
}

/** The owner of either side ends an active contract (→ `ended`). */
export async function endAgreement(
  _tx: Tx,
  actor: Actor,
  rawInput: EndAgreementInput,
): Promise<AgreementRecord> {
  assertCan(actor, "agreement.end");
  parseInput(endAgreementSchema, rawInput);
  throw notImplemented("endAgreement");
}
