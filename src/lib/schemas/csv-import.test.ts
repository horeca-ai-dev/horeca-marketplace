import { describe, expect, it } from "vitest";
import { CSV_FIXED_COLUMNS } from "./csv-import";

describe("CSV import columns", () => {
  it("never carry stock: it comes only from the supplier's API (decision 012 §7, D7-B3)", () => {
    for (const column of CSV_FIXED_COLUMNS) {
      expect(column).not.toMatch(/stock|qty_available|available|inventory/i);
    }
  });
});
