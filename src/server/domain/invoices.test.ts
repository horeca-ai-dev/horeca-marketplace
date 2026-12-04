/**
 * The checks the pro-forma download makes BEFORE touching the database (policy, input). What it reads, the file and
 * the re-render are tested against a real database and storage in tests/integration/invoice-download.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { Tx } from "@/server/db/tx";
import { NotFound } from "./errors";
import { getInvoiceFile, requestInvoiceRender } from "./invoices";
import { ACTORS } from "./testing/authz-harness";

const { buyerMember, supplierOwner, supplierMember } = ACTORS;
// Never reached: every case below is refused before the first query.
const tx = {} as Tx;
const orderId = "11111111-1111-4111-8111-111111111111";

describe("pro-forma download: refused before the database", () => {
  it("D13-B2: a supplier gets NotFound — the pro-forma lists other suppliers' lines and prices", async () => {
    for (const actor of [supplierOwner, supplierMember]) {
      await expect(
        getInvoiceFile(tx, actor, { orderId }),
      ).rejects.toBeInstanceOf(NotFound);
      await expect(
        requestInvoiceRender(tx, actor, { orderId }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });

  it("a malformed id or an extra key is NotFound (the route answers 404), not a Validation error", async () => {
    for (const input of [
      { orderId: "nope" },
      { orderId: "" },
      { orderId, buyerOrgId: "org-x" },
    ]) {
      await expect(
        getInvoiceFile(tx, buyerMember, input as never),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });
});
