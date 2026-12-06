/**
 * The admin's "Create supplier" form (D16-A0) — pure, no React: the form's schema, its fields, and what went wrong →
 * which field and which catalogue message. The contract itself is `createSupplierSchema` (src/lib/schemas/supplier.ts,
 * D16-B0), unchanged; the server validates with it again.
 *
 * Why a form schema on top of it: the IBAN is optional, and an input left empty holds "" — which the contract's
 * `ibanSchema.optional()` rejects as an invalid IBAN. Here an empty (or blank) IBAN field means "not given".
 *
 * Why keys and not the server's text: the server's messages are English; users read Montenegrin. The field rules are
 * the register form's, so their messages are reused (`auth.errors.*`, `company.errors.iban.invalid`); only the two
 * "already used" messages are this screen's own — the register form's speak to the person registering.
 */
import { z } from "zod";
import {
  COMPANY_FIELDS,
  fieldErrorKey,
  TAKEN,
  type CompanyFieldName,
  type FieldErrorKey,
  type FormErrorKey,
} from "@/lib/auth/form-errors";
import { ibanSchema } from "@/lib/schemas/company";
import { createSupplierSchema } from "@/lib/schemas/supplier";

export const supplierFormSchema = createSupplierSchema.extend({
  iban: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    ibanSchema.optional(),
  ),
});

/** What the form sends to `createSupplierAction`: trimmed, the IBAN normalised or left out. */
export type SupplierFormOutput = z.output<typeof supplierFormSchema>;

export type SupplierFormPath =
  `company.${CompanyFieldName}` | "owner.name" | "owner.email" | "iban";

/** Every field in the order of the page (the error summary lists them in this order). */
export const SUPPLIER_FORM_PATHS: readonly SupplierFormPath[] = [
  ...COMPANY_FIELDS.map((name) => `company.${name}` as const),
  "owner.name",
  "owner.email",
  "iban",
];

export type SupplierFieldErrorKey =
  | FieldErrorKey
  | "company.errors.iban.invalid"
  | `adminSuppliers.errors.${"emailTaken" | "taxIdTaken"}`;

/**
 * The message for an invalid field. `type` is React Hook Form's error type: `TAKEN` is set for a 409 on the owner's
 * e-mail or the tax ID. Zod's own (English) text is never shown.
 */
export function supplierFieldErrorKey(
  path: SupplierFormPath,
  value: unknown,
  type?: string,
): SupplierFieldErrorKey {
  if (type === TAKEN && path === "owner.email") {
    return "adminSuppliers.errors.emailTaken";
  }
  if (type === TAKEN && path === "company.taxId") {
    return "adminSuppliers.errors.taxIdTaken";
  }
  // Optional: there is no "required" message, an empty IBAN is never an error.
  if (path === "iban") return "company.errors.iban.invalid";
  const name = path.split(".")[1] as "name" | "email" | CompanyFieldName;
  return fieldErrorKey(name, value);
}

/**
 * The action's `serverError` (src/server/actions/safe-action.ts) → what the form does:
 *   - `field`: the value is already used (409) — the error goes on that field;
 *   - `login`: no session any more — the form sends the admin to the login page;
 *   - `form`: a message that belongs to no field.
 * A 409 is told apart by its `reason`, never by its English message.
 */
export type CreateSupplierFailure =
  | { kind: "field"; path: "owner.email" | "company.taxId" }
  | { kind: "login" }
  | { kind: "form"; formKey: FormErrorKey };

export function mapCreateSupplierError(
  error: { code: string; reason?: string } | undefined,
): CreateSupplierFailure {
  if (error?.code === "CONFLICT" && error.reason === "EMAIL_TAKEN") {
    return { kind: "field", path: "owner.email" };
  }
  if (error?.code === "CONFLICT" && error.reason === "TAX_ID_TAKEN") {
    return { kind: "field", path: "company.taxId" };
  }
  if (error?.code === "UNAUTHENTICATED") return { kind: "login" };
  if (error?.code === "VALIDATION") {
    return { kind: "form", formKey: "auth.errors.form.validation" };
  }
  // No answer at all (network), NOT_FOUND (no longer a platform member), INTERNAL, an unknown conflict.
  return { kind: "form", formKey: "auth.errors.form.generic" };
}
