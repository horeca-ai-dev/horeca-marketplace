/**
 * Contracts between a buyer and a supplier — the contract between the screens (D8-A1 cart, D9-A3 contract screens)
 * and the agreement services (D8-B4, `src/server/domain/agreements.ts`). Written first (D8-B1a) so the screens can be
 * built while the services are written. Decision 012 §3.
 *
 * Lifecycle: `requested` → `active` | `rejected`; `active` → `ended`. The buyer asks, the supplier always decides,
 * the OWNER of either side ends an active contract. At most one `requested` or `active` contract per buyer and
 * supplier. An active contract enables purchase mode `direct` for that pair; it is not a request for a quote.
 *
 * Shared by UI and server (CLAUDE.md rule 13). Unknown keys are rejected.
 */
import { z } from "zod";

export const AGREEMENT_STATUSES = [
  "requested",
  "active",
  "rejected",
  "ended",
] as const;
export type AgreementStatusValue = (typeof AGREEMENT_STATUSES)[number];

const note = z
  .string()
  .trim()
  .max(500)
  .nullish()
  .transform((value) => (value ? value : null));

/** The buyer asks one supplier for a contract. */
export const requestAgreementSchema = z.strictObject({
  supplierOrgId: z.string().min(1).max(64),
  buyerNote: note,
});

/** The supplier accepts. `paymentTermDays` is informational only (the platform does not collect it). */
export const acceptAgreementSchema = z.strictObject({
  agreementId: z.uuid(),
  paymentTermDays: z.number().int().min(0).max(365).nullish(),
  supplierNote: note,
});

export const rejectAgreementSchema = z.strictObject({
  agreementId: z.uuid(),
  supplierNote: note,
});

export const endAgreementSchema = z.strictObject({
  agreementId: z.uuid(),
});

/** One own contract (the side panel of "My contracts" and the supplier's list). */
export const getAgreementSchema = z.strictObject({
  agreementId: z.uuid(),
});

/** Own contracts (as the buyer or as the supplier), newest request first. */
export const listAgreementsSchema = z.strictObject({
  status: z.enum(AGREEMENT_STATUSES).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});

export type RequestAgreementInput = z.input<typeof requestAgreementSchema>;
export type AcceptAgreementInput = z.input<typeof acceptAgreementSchema>;
export type RejectAgreementInput = z.input<typeof rejectAgreementSchema>;
export type EndAgreementInput = z.input<typeof endAgreementSchema>;
export type GetAgreementInput = z.input<typeof getAgreementSchema>;
export type ListAgreementsInput = z.input<typeof listAgreementsSchema>;

// ───────────────────────── results ─────────────────────────

/**
 * Where a buyer stands with one supplier. A `rejected` or `ended` contract is `none` again: the buyer may ask anew.
 * This decides the cart group's choices: `active` → direct or card; `none` → card or "request a contract";
 * `requested` → card only.
 */
export type AgreementState =
  | { status: "none" }
  | { status: "requested"; agreementId: string }
  | {
      status: "active";
      agreementId: string;
      /** Informational: days to pay, as agreed. `null` = not stated. */
      paymentTermDays: number | null;
    };

/** One contract, for the supplier's inbox and the buyer's "My contracts". Dates are ISO 8601. */
export type AgreementRecord = {
  id: string;
  buyerOrgId: string;
  buyerName: string;
  supplierOrgId: string;
  supplierName: string;
  status: AgreementStatusValue;
  paymentTermDays: number | null;
  buyerNote: string | null;
  supplierNote: string | null;
  requestedAt: string;
  decidedAt: string | null;
  endedAt: string | null;
};

export type AgreementPage = {
  items: AgreementRecord[];
  total: number;
  page: number;
  pageSize: number;
};
