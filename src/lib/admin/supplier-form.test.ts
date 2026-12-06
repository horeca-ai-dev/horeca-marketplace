import { describe, expect, it } from "vitest";
import { TAKEN } from "@/lib/auth/form-errors";
import { createSupplierSchema } from "@/lib/schemas/supplier";
import {
  mapCreateSupplierError,
  SUPPLIER_FORM_PATHS,
  supplierFieldErrorKey,
  supplierFormSchema,
} from "./supplier-form";

/** What the inputs hold when the admin typed only the required fields. */
const typed = {
  company: {
    legalName: "  Primorka d.o.o. ",
    taxId: "02000017",
    addressLine: "Obala 5",
    city: "Bar",
    postalCode: "85000",
    contactEmail: "prodaja@primorka.example",
    contactPhone: "",
  },
  owner: { name: "Čedomir Đurović", email: "cedomir@primorka.example" },
  iban: "",
};

describe("supplierFormSchema", () => {
  it("leaves an empty or blank IBAN out, so the contract accepts the result", () => {
    for (const iban of ["", "   "]) {
      const output = supplierFormSchema.parse({ ...typed, iban });
      expect(output.iban).toBeUndefined();
      expect(output.company.legalName).toBe("Primorka d.o.o.");
      expect(output.company.contactPhone).toBeUndefined();
      // The server parses the form's output with the contract again.
      expect(createSupplierSchema.safeParse(output).success).toBe(true);
    }
  });

  it("normalises a typed IBAN (spaces, lower case)", () => {
    const output = supplierFormSchema.parse({
      ...typed,
      iban: "me25 5050 0001 2345 6789 51",
    });
    expect(output.iban).toBe("ME25505000012345678951");
    expect(createSupplierSchema.safeParse(output).success).toBe(true);
  });

  it("reports an invalid IBAN on the iban field", () => {
    const parsed = supplierFormSchema.safeParse({
      ...typed,
      iban: "ME25505000012345678952",
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path.join("."))).toEqual([
      "iban",
    ]);
  });

  it("reports every invalid field under a path the form knows, and rejects unknown keys", () => {
    const parsed = supplierFormSchema.safeParse({
      company: { ...typed.company, taxId: "123", postalCode: "x" },
      owner: { name: "", email: "not-an-email" },
      iban: "",
    });
    const paths = parsed.error?.issues.map((issue) => issue.path.join("."));
    expect(paths).toEqual([
      "company.taxId",
      "company.postalCode",
      "owner.name",
      "owner.email",
    ]);
    for (const path of paths ?? []) {
      expect(SUPPLIER_FORM_PATHS).toContain(path);
    }
    expect(
      supplierFormSchema.safeParse({ ...typed, organizationId: "t_1" }).success,
    ).toBe(false);
  });
});

describe("supplierFieldErrorKey", () => {
  it("an empty required field → required, anything else → the field's format message", () => {
    expect(supplierFieldErrorKey("company.taxId", "")).toBe(
      "auth.errors.taxId.required",
    );
    expect(supplierFieldErrorKey("company.taxId", "123")).toBe(
      "auth.errors.taxId.invalid",
    );
    expect(supplierFieldErrorKey("owner.name", " ")).toBe(
      "auth.errors.name.required",
    );
    expect(supplierFieldErrorKey("owner.email", "x")).toBe(
      "auth.errors.email.invalid",
    );
    expect(supplierFieldErrorKey("company.contactPhone", "x".repeat(60))).toBe(
      "auth.errors.contactPhone.invalid",
    );
  });

  it("the optional IBAN has only a format message", () => {
    expect(supplierFieldErrorKey("iban", "ME00")).toBe(
      "company.errors.iban.invalid",
    );
  });

  it("a value already used gets this screen's own message, not the register form's", () => {
    expect(supplierFieldErrorKey("owner.email", "a@b.me", TAKEN)).toBe(
      "adminSuppliers.errors.emailTaken",
    );
    expect(supplierFieldErrorKey("company.taxId", "02000017", TAKEN)).toBe(
      "adminSuppliers.errors.taxIdTaken",
    );
  });
});

describe("mapCreateSupplierError", () => {
  it("a 409 goes on its field, by reason", () => {
    expect(
      mapCreateSupplierError({ code: "CONFLICT", reason: "EMAIL_TAKEN" }),
    ).toEqual({ kind: "field", path: "owner.email" });
    expect(
      mapCreateSupplierError({ code: "CONFLICT", reason: "TAX_ID_TAKEN" }),
    ).toEqual({ kind: "field", path: "company.taxId" });
  });

  it("no session → the login page", () => {
    expect(mapCreateSupplierError({ code: "UNAUTHENTICATED" })).toEqual({
      kind: "login",
    });
  });

  it("everything else is a form message; nothing internal is shown", () => {
    expect(mapCreateSupplierError({ code: "VALIDATION" })).toEqual({
      kind: "form",
      formKey: "auth.errors.form.validation",
    });
    for (const error of [
      undefined,
      { code: "NOT_FOUND" },
      { code: "INTERNAL" },
      { code: "CONFLICT" },
      { code: "CONFLICT", reason: "ALREADY_HAS_COMPANY" },
    ]) {
      expect(mapCreateSupplierError(error)).toEqual({
        kind: "form",
        formKey: "auth.errors.form.generic",
      });
    }
  });
});
