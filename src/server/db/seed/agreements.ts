/**
 * Seeds the demo contract (D8-A1): Hotel Adriatik (buyer-hotel) has an ACTIVE contract with Gastro Oprema
 * (supplier-a), so the cart's direct purchase mode can be seen right after a seed — the hotel then has one
 * supplier with a contract and two without; Kafe Bar Lipa (buyer-cafe) has none.
 *
 * THROUGH the contract services, like the demo products: the buyer's owner asks (`requestAgreement`), the
 * supplier's owner accepts (`acceptAgreement`), each as `horeca_app` inside `withTx(actor)` — so the real
 * policies, RLS and the guard trigger apply, and there is no insert into `supplier_agreements` here. The two
 * e-mails the services enqueue (request → supplier, decision → buyer) land in Mailpit when the worker runs.
 *
 * Idempotent: the pair's standing is read first. Already active → nothing happens. A request that is still
 * waiting (a run that stopped half-way, or a request made by hand) is accepted. So a second run changes
 * nothing and does not fail. NOTE: a contract that somebody ENDED or REJECTED counts as "none" (the buyer may
 * ask again), so a later seed run creates a new active one.
 *
 * The owner connection is used only to look up who the two actors are — the seed has no session.
 */
import { and, asc, eq } from "drizzle-orm";
import type { Actor } from "@/server/domain/actor";
import {
  acceptAgreement,
  getAgreementWith,
  requestAgreement,
} from "@/server/domain/agreements";
import type { Db } from "../client";
import { member, organization } from "../schema";
import { withTx } from "../tx";
import { demoOrgSlug } from "./demo-data";

export type AgreementSeedResult = {
  agreementsCreated: number;
};

/** Demo organization keys (demo-data.ts). `paymentTermDays` is informational only. */
export const DEMO_AGREEMENTS = [
  { buyer: "buyer-hotel", supplier: "supplier-a", paymentTermDays: 30 },
] as const;

/** The organization's owner as an actor — what the session would resolve to if that user were logged in. */
export async function ownerActor(
  owner: Db,
  key: string,
  orgType: "buyer" | "supplier",
): Promise<Actor> {
  const [row] = await owner
    .select({ orgId: organization.id, userId: member.userId })
    .from(organization)
    .innerJoin(member, eq(member.organizationId, organization.id))
    .where(
      and(eq(organization.slug, demoOrgSlug(key)), eq(member.role, "owner")),
    )
    .orderBy(asc(member.createdAt))
    .limit(1);
  if (!row) {
    throw new Error(`Demo organization ${key} has no owner — seed order?`);
  }
  return { userId: row.userId, orgId: row.orgId, orgType, role: "owner" };
}

/** Makes every demo contract active that is not active yet. `owner` is the seed's owner connection (lookups only). */
export async function seedAgreements(owner: Db): Promise<AgreementSeedResult> {
  let agreementsCreated = 0;
  for (const spec of DEMO_AGREEMENTS) {
    const buyer = await ownerActor(owner, spec.buyer, "buyer");
    const supplier = await ownerActor(owner, spec.supplier, "supplier");

    const standing = await withTx(buyer, (tx) =>
      getAgreementWith(tx, buyer, supplier.orgId),
    );
    if (standing.status === "active") continue;

    const agreementId =
      standing.status === "requested"
        ? standing.agreementId
        : (
            await withTx(buyer, (tx) =>
              requestAgreement(tx, buyer, { supplierOrgId: supplier.orgId }),
            )
          ).id;
    await withTx(supplier, (tx) =>
      acceptAgreement(tx, supplier, {
        agreementId,
        paymentTermDays: spec.paymentTermDays,
      }),
    );
    agreementsCreated += 1;
  }
  return { agreementsCreated };
}
