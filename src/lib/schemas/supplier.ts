/**
 * "Create supplier" (D16-B0; decision 012 §8; matrix: supplier.create) — the contract between the admin's form
 * (D16-A0) and `createSupplier`.
 *
 * Suppliers do not register: the platform admin creates the company (approved at once) and its first user, the owner.
 * The owner has no password yet; they set it through the link the admin is shown once (and that also goes to the
 * owner's e-mail). Shared by UI and server (rule 13); unknown keys are rejected.
 */
import { z } from "zod";
import { ibanSchema } from "./company";
import { companySchema } from "./registration";

/** How long the set-password link of a new supplier works (a normal password reset: one hour). */
export const SET_PASSWORD_LINK_DAYS = 7;

export const createSupplierSchema = z.strictObject({
  /** The same company fields as a buyer's registration. `contactEmail` is the company's address (orders, contracts). */
  company: companySchema,
  /** The person who gets the account and becomes the company's owner. */
  owner: z.strictObject({
    name: z.string().trim().min(2).max(100),
    email: z.email().max(254),
  }),
  /** For payouts. Optional: the owner can enter it later on the company page. */
  iban: ibanSchema.optional(),
});

export type CreateSupplierInput = z.input<typeof createSupplierSchema>;

export type CreatedSupplier = {
  organizationId: string;
  /** Show it ONCE, to the admin who hands it to the supplier: it lets whoever has it set the owner's password. */
  setPasswordUrl: string;
  /** ISO 8601. */
  setPasswordExpiresAt: string;
};
