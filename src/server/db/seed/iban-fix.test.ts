import { describe, expect, it } from "vitest";
import { isValidIban, normalizeIban } from "@/lib/schemas/company";
import { DEMO_ORGS } from "./demo-data";
import { LEGACY_DEMO_IBANS } from "./iban-fix";
import { DEFAULT_SETTINGS } from "./settings";

const valid = (iban: string) => isValidIban(normalizeIban(iban));

const seededSupplierIbans = DEMO_ORGS.filter((o) => o.type === "supplier").map(
  (o) => o.iban,
);

describe("seeded IBANs", () => {
  it("every supplier IBAN in the seed passes the mod-97 check", () => {
    expect(seededSupplierIbans.length).toBeGreaterThan(0);
    for (const iban of seededSupplierIbans) {
      expect(iban, String(iban)).toBeDefined();
      expect(valid(iban!), iban).toBe(true);
    }
  });

  it("the platform company's IBAN in the settings seed passes the check", () => {
    const company = DEFAULT_SETTINGS.platform_company as { iban: string };
    expect(valid(company.iban)).toBe(true);
  });

  it("the supplier IBANs are different from each other", () => {
    expect(new Set(seededSupplierIbans).size).toBe(seededSupplierIbans.length);
  });
});

describe("LEGACY_DEMO_IBANS", () => {
  it("every old value is invalid and every new value is valid", () => {
    for (const [wrong, right] of Object.entries(LEGACY_DEMO_IBANS)) {
      expect(valid(wrong), `old ${wrong}`).toBe(false);
      expect(valid(right), `new ${right}`).toBe(true);
    }
  });

  it("the new values are exactly the IBANs the seed inserts now (the map cannot drift from the constants)", () => {
    expect(Object.values(LEGACY_DEMO_IBANS).sort()).toEqual(
      [...seededSupplierIbans].sort(),
    );
  });

  it("old and new differ only in the check digits", () => {
    for (const [wrong, right] of Object.entries(LEGACY_DEMO_IBANS)) {
      expect(wrong.slice(0, 2)).toBe(right.slice(0, 2));
      expect(wrong.slice(4)).toBe(right.slice(4));
      expect(wrong.slice(2, 4)).not.toBe(right.slice(2, 4));
    }
  });
});
