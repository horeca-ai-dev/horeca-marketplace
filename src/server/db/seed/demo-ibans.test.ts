import { describe, expect, it } from "vitest";
import { isValidIban, normalizeIban } from "@/lib/schemas/company";
import { DEMO_ORGS } from "./demo-data";
import { DEFAULT_SETTINGS } from "./settings";

const valid = (iban: string) => isValidIban(normalizeIban(iban));

const seededSupplierIbans = DEMO_ORGS.filter((o) => o.type === "supplier").map(
  (o) => o.iban,
);

// The seed's IBANs are made up but must be VALID (issue #82): an invalid one made the company page refuse the form
// even when the supplier changed nothing.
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
