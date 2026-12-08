/**
 * The contract state machine (MR-B4, CLAUDE.md rule 10) — one table decides every status change of a contract:
 *
 *   requested ──accept──▶ active ──end──▶ ended
 *       │
 *       └──────reject──▶ rejected
 *
 *   | from      | event  | who              | to       |
 *   |-----------|--------|------------------|----------|
 *   | requested | accept | supplier         | active   |
 *   | requested | reject | supplier         | rejected |
 *   | active    | end    | buyer, supplier  | ended    |
 *
 * `rejected` and `ended` are final. A request is not a change: it inserts a new `requested` contract
 * (`requestAgreement`). Like the sub-order machine, the table knows the SIDE only: that ending needs the OWNER of a
 * side, and that the contract is the actor's own, is policy.can's and the domain's job (403 / 404 come first). The
 * guard trigger `app.supplier_agreements_guard` checks the same changes again in the database.
 *
 * Pure and framework-free; `transitionAgreement` (src/server/domain/agreements.ts) throws a Conflict on a refusal.
 */
import type { AgreementStatusValue } from "@/lib/schemas/agreement";

export const AGREEMENT_EVENTS = ["accept", "reject", "end"] as const;
export type AgreementEvent = (typeof AGREEMENT_EVENTS)[number];

/** The side of the actor (= its organization type). */
export type AgreementSide = "buyer" | "supplier" | "platform";

export type AgreementStep =
  | { ok: true; to: AgreementStatusValue }
  | { ok: false; reason: "AGREEMENT_STATE_INVALID" };

type Edge = { to: AgreementStatusValue; sides: readonly AgreementSide[] };

const TABLE: Record<
  AgreementStatusValue,
  Partial<Record<AgreementEvent, Edge>>
> = {
  requested: {
    accept: { to: "active", sides: ["supplier"] },
    reject: { to: "rejected", sides: ["supplier"] },
  },
  active: {
    end: { to: "ended", sides: ["buyer", "supplier"] },
  },
  rejected: {},
  ended: {},
};

/** The status after `event` by `side`, or the refusal. */
export function nextAgreementStatus(
  status: AgreementStatusValue,
  event: AgreementEvent,
  side: AgreementSide,
): AgreementStep {
  const edge = TABLE[status][event];
  if (!edge || !edge.sides.includes(side)) {
    return { ok: false, reason: "AGREEMENT_STATE_INVALID" };
  }
  return { ok: true, to: edge.to };
}
