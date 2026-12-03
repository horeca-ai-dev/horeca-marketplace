/**
 * verifySignature (D11-B2c) — checked against the mock gateway's own signer, so both sides of the contract agree.
 */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signatureHeader } from "@/mock-services/gateway-service";
import { TOLERANCE_SECONDS, verifySignature } from "./signature";

const SECRET = "s".repeat(32);
const NOW = 1_796_000_000;
const body = JSON.stringify({
  id: "evt_abc",
  type: "payment.succeeded",
  data: { paymentId: "pay_abc", amountCents: 2420, currency: "EUR" },
});
const hmac = (secret: string, t: number | string, raw: string) =>
  createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");

describe("verifySignature", () => {
  it("accepts the gateway's own header over the raw body", () => {
    expect(
      verifySignature(body, signatureHeader(SECRET, NOW, body), SECRET, NOW),
    ).toEqual({ ok: true });
  });

  it("accepts `t` up to 5 minutes away either way, refuses one second more", () => {
    for (const t of [NOW - TOLERANCE_SECONDS, NOW + TOLERANCE_SECONDS]) {
      expect(
        verifySignature(body, signatureHeader(SECRET, t, body), SECRET, NOW),
      ).toEqual({ ok: true });
    }
    for (const t of [
      NOW - TOLERANCE_SECONDS - 1,
      NOW + TOLERANCE_SECONDS + 1,
    ]) {
      expect(
        verifySignature(body, signatureHeader(SECRET, t, body), SECRET, NOW),
      ).toEqual({ ok: false, reason: "expired" });
    }
    expect(TOLERANCE_SECONDS).toBe(300);
  });

  it("refuses a changed body, another secret, or a `t` the HMAC was not made with", () => {
    const header = signatureHeader(SECRET, NOW, body);
    const mismatch = { ok: false, reason: "mismatch" };
    // One character of the amount changed; re-serialised JSON (other spacing) is a different body too.
    expect(
      verifySignature(body.replace("2420", "2421"), header, SECRET, NOW),
    ).toEqual(mismatch);
    expect(
      verifySignature(
        JSON.stringify(JSON.parse(body), null, 1),
        header,
        SECRET,
        NOW,
      ),
    ).toEqual(mismatch);
    expect(verifySignature(body, header, "x".repeat(32), NOW)).toEqual(
      mismatch,
    );
    const v1 = hmac(SECRET, NOW, body);
    expect(verifySignature(body, `t=${NOW + 1},v1=${v1}`, SECRET, NOW)).toEqual(
      mismatch,
    );
  });

  it("a missing or malformed header is refused before any HMAC is computed", () => {
    for (const header of [null, ""]) {
      expect(verifySignature(body, header, SECRET, NOW)).toEqual({
        ok: false,
        reason: "missing",
      });
    }
    const v1 = hmac(SECRET, NOW, body);
    for (const header of [
      `v1=${v1}`,
      `t=${NOW}`,
      `t=${NOW},v1=${v1.slice(1)}`,
      `t=${NOW},v1=${v1.toUpperCase()}`,
      `t=${NOW},v1=${v1},v0=${v1}`,
      `t=-${NOW},v1=${v1}`,
      `t=${NOW}.5,v1=${v1}`,
      `v1=${v1},t=${NOW}`,
    ]) {
      expect(verifySignature(body, header, SECRET, NOW)).toEqual({
        ok: false,
        reason: "malformed",
      });
    }
  });
});
