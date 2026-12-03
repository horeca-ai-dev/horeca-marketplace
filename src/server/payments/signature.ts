/**
 * Verifies the gateway's `Gateway-Signature` header (decision 012 §6; D11-B2c):
 *
 *   Gateway-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(PAYMENT_WEBHOOK_SECRET, "<t>.<raw body>")>
 *
 * - over the RAW body, exactly as received (parsing and re-serialising JSON would change the bytes);
 * - compared in constant time (`timingSafeEqual`), so the answer time does not reveal how many characters matched;
 * - `t` must be within `TOLERANCE_SECONDS` of now, so a captured request cannot be replayed later (the gateway's own
 *   retries and the admin replay sign again with a fresh `t`).
 * Pure: the secret and the clock are passed in.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** How far `t` may be from now, either way (clock skew + delivery time). */
export const TOLERANCE_SECONDS = 5 * 60;

export type SignatureCheck =
  | { ok: true }
  | { ok: false; reason: "missing" | "malformed" | "expired" | "mismatch" };

const HEADER = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/;

export function verifySignature(
  rawBody: string,
  header: string | null,
  secret: string,
  nowSeconds: number,
): SignatureCheck {
  if (!header) return { ok: false, reason: "missing" };
  const match = HEADER.exec(header.trim());
  if (!match) return { ok: false, reason: "malformed" };
  const t = Number(match[1]);
  if (Math.abs(nowSeconds - t) > TOLERANCE_SECONDS) {
    return { ok: false, reason: "expired" };
  }
  const expected = createHmac("sha256", secret)
    .update(`${match[1]}.${rawBody}`)
    .digest();
  const given = Buffer.from(match[2]!, "hex");
  // Both are 32 bytes (the regex allows exactly 64 hex digits), as timingSafeEqual requires.
  return timingSafeEqual(expected, given)
    ? { ok: true }
    : { ok: false, reason: "mismatch" };
}
