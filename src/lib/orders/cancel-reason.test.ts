import { describe, expect, it } from "vitest";
import { SYSTEM_CANCEL_REASONS } from "@/lib/schemas/order";
import messages from "../../../messages/sr-Latn-ME.json";
import { systemCancelReasonOf } from "./cancel-reason";

describe("systemCancelReasonOf", () => {
  it("recognises every system code", () => {
    for (const code of SYSTEM_CANCEL_REASONS) {
      expect(systemCancelReasonOf(code)).toBe(code);
    }
  });

  it("leaves a person's text (and no reason) alone", () => {
    for (const reason of [
      "Nema robe.",
      "payment_expired ",
      "Payment_expired",
      "",
      null,
    ]) {
      expect(systemCancelReasonOf(reason)).toBeNull();
    }
  });

  it("every system code has its text in the catalogue, and nothing else does", () => {
    expect(Object.keys(messages.subOrderCancelReason).sort()).toEqual(
      [...SYSTEM_CANCEL_REASONS].sort(),
    );
  });
});
