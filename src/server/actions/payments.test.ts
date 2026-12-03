/**
 * payOrderAction (D11-A5) — the wrapper only: what it passes to `payOrder` and what the client receives. `payOrder`
 * itself (gateway, attempts, 404 / 409) is tested with D11-B2; here it is a mock, and so is the session.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/actor", () => ({ resolveActor: vi.fn() }));
vi.mock("@/server/payments/pay-order", () => ({ payOrder: vi.fn() }));

import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound } from "@/server/domain/errors";
import { resolveActor } from "@/server/auth/actor";
import { payOrder } from "@/server/payments/pay-order";
import { payOrderAction } from "./payments";

const BUYER: Actor = {
  userId: "00000000-0000-4000-8000-000000000001",
  orgId: "00000000-0000-4000-8000-000000000002",
  orgType: "buyer",
  role: "member",
};
const ORDER_ID = "00000000-0000-4000-8000-000000000003";

beforeEach(() => {
  vi.mocked(resolveActor).mockReset().mockResolvedValue(BUYER);
  vi.mocked(payOrder).mockReset();
});

describe("payOrderAction", () => {
  it("calls payOrder with the session's actor and the parsed input, and answers its result", async () => {
    const answer = {
      status: "redirect" as const,
      redirectUrl: "http://localhost:4010/gateway/pay/pay_1",
    };
    vi.mocked(payOrder).mockResolvedValue(answer);

    const result = await payOrderAction({ orderId: ORDER_ID });

    expect(payOrder).toHaveBeenCalledTimes(1);
    expect(payOrder).toHaveBeenCalledWith(BUYER, { orderId: ORDER_ID });
    expect(result.data).toEqual(answer);
  });

  it("passes `unavailable` through unchanged", async () => {
    vi.mocked(payOrder).mockResolvedValue({ status: "unavailable" });
    const result = await payOrderAction({ orderId: ORDER_ID });
    expect(result.data).toEqual({ status: "unavailable" });
  });

  it("answers NOTHING_TO_PAY as a CONFLICT with its reason", async () => {
    vi.mocked(payOrder).mockRejectedValue(
      new Conflict("Nothing to pay.", { reason: "NOTHING_TO_PAY" }),
    );
    const result = await payOrderAction({ orderId: ORDER_ID });
    expect(result.serverError).toEqual({
      ok: false,
      code: "CONFLICT",
      message: "Nothing to pay.",
      reason: "NOTHING_TO_PAY",
    });
  });

  it("answers another buyer's or an unknown order as NOT_FOUND", async () => {
    vi.mocked(payOrder).mockRejectedValue(new NotFound());
    const result = await payOrderAction({ orderId: ORDER_ID });
    expect(result.serverError).toMatchObject({ code: "NOT_FOUND" });
  });

  it.each([
    ["a malformed id", { orderId: "not-a-uuid" }],
    ["an unknown key", { orderId: ORDER_ID, buyerOrgId: ORDER_ID }],
  ])("rejects %s before payOrder is called", async (_, input) => {
    const result = await payOrderAction(
      input as Parameters<typeof payOrderAction>[0],
    );
    expect(result.validationErrors).toBeDefined();
    expect(payOrder).not.toHaveBeenCalled();
  });
});
