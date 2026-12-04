/**
 * The checks `getAgreement` makes BEFORE touching the database (input). What it reads, and who may read it, is
 * tested against a real database in tests/integration/agreements.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { Tx } from "@/server/db/tx";
import { getAgreement } from "./agreements";
import { NotFound } from "./errors";
import { ACTORS } from "./testing/authz-harness";

// Never reached: every case below is refused before the first query.
const tx = {} as Tx;
const uuid = "00000000-0000-4000-8000-000000000001";

describe("getAgreement: refused before the database", () => {
  it("a malformed id (or extra keys) is NotFound, not a Validation error — the page shows a 404", async () => {
    for (const actor of [ACTORS.buyerMember, ACTORS.supplierMember]) {
      for (const agreementId of ["nope", "123", ""]) {
        await expect(
          getAgreement(tx, actor, { agreementId }),
        ).rejects.toBeInstanceOf(NotFound);
      }
      await expect(
        getAgreement(tx, actor, {
          agreementId: uuid,
          buyerOrgId: "org-b",
        } as never),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });
});
