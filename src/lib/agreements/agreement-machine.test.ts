/**
 * The contract state machine, checked against an independent list of the legal changes: EVERY combination of status,
 * event and side is tried (4 × 3 × 3 = 36), so a change that slipped into the table by mistake fails here as surely
 * as one that is missing.
 */
import { describe, expect, it } from "vitest";
import { AGREEMENT_STATUSES } from "@/lib/schemas/agreement";
import {
  AGREEMENT_EVENTS,
  nextAgreementStatus,
  type AgreementSide,
} from "./agreement-machine";

const SIDES: AgreementSide[] = ["buyer", "supplier", "platform"];

/** The legal changes as `from event side → to`, written out by hand (decision 012 §3, the permission matrix). */
const LEGAL = new Map<string, string>([
  ["requested accept supplier", "active"],
  ["requested reject supplier", "rejected"],
  ["active end buyer", "ended"],
  ["active end supplier", "ended"],
]);

describe("nextAgreementStatus", () => {
  it("allows exactly the legal changes and refuses every other pair", () => {
    let tried = 0;
    let allowed = 0;
    for (const status of AGREEMENT_STATUSES)
      for (const event of AGREEMENT_EVENTS)
        for (const side of SIDES) {
          tried += 1;
          const to = LEGAL.get(`${status} ${event} ${side}`);
          const step = nextAgreementStatus(status, event, side);
          if (to) {
            allowed += 1;
            expect(step, `${status} ${event} ${side}`).toEqual({
              ok: true,
              to,
            });
          } else {
            expect(step, `${status} ${event} ${side}`).toEqual({
              ok: false,
              reason: "AGREEMENT_STATE_INVALID",
            });
          }
        }
    expect(tried).toBe(36);
    expect(allowed).toBe(LEGAL.size);
  });

  it("final statuses allow nothing", () => {
    for (const status of ["rejected", "ended"] as const)
      for (const event of AGREEMENT_EVENTS)
        for (const side of SIDES)
          expect(nextAgreementStatus(status, event, side).ok).toBe(false);
  });
});
