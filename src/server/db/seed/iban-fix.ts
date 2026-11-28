/**
 * Corrects the demo IBANs that were seeded before 28.11.2026 (issue #82).
 *
 * The seed used to give the demo suppliers IBANs with WRONG check digits on purpose (`ME25…0002`), which made the
 * company page refuse the form even when the supplier changed nothing. The constants in `demo-data.ts` are now
 * correct, but the seed only INSERTS missing rows, so staging and production keep the old values until this step
 * runs. It is idempotent and only touches a row whose IBAN is still EXACTLY the old wrong value — a supplier who
 * has typed their own IBAN since is never overwritten.
 *
 * Runs as `horeca_owner` in the seed (like the other seed steps), after the demo organizations exist. Delete this
 * file together with `LEGACY_DEMO_IBANS` once every environment has been seeded once after 28.11.
 */
import { eq } from "drizzle-orm";
import { supplierProfiles } from "../schema";
import type { Tx } from "../tx";

/** The wrong value that used to be seeded → the correct one that `demo-data.ts` seeds now. */
export const LEGACY_DEMO_IBANS: Readonly<Record<string, string>> = {
  ME25000000000000000002: "ME95000000000000000002",
  ME25000000000000000003: "ME68000000000000000003",
  ME25000000000000000004: "ME41000000000000000004",
  ME25000000000000000007: "ME57000000000000000007",
};

export type IbanFixResult = { ibansCorrected: number };

export async function correctDemoIbans(tx: Tx): Promise<IbanFixResult> {
  let ibansCorrected = 0;
  for (const [wrong, right] of Object.entries(LEGACY_DEMO_IBANS)) {
    const updated = await tx
      .update(supplierProfiles)
      .set({ iban: right, updatedAt: new Date() })
      .where(eq(supplierProfiles.iban, wrong))
      .returning({ organizationId: supplierProfiles.organizationId });
    ibansCorrected += updated.length;
  }
  return { ibansCorrected };
}
