/**
 * The ledger Server Actions (D11-A2) — the wrappers only: what each passes to its service and what the client
 * receives. The services themselves (balance check, lock, audit, 404 / 409) are tested with D11-B1
 * (tests/integration/ledger.test.ts); here they are mocks, and so are the session and the transaction.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/actor", () => ({ resolveActor: vi.fn() }));
vi.mock("@/server/db/tx", () => ({ withTx: vi.fn() }));
vi.mock("@/server/domain/ledger", () => ({
  recordPayout: vi.fn(),
  recordAdjustment: vi.fn(),
  recordCommissionPayment: vi.fn(),
  setDefaultCommissionRate: vi.fn(),
}));

import type { RecordedLedgerEntry } from "@/lib/schemas/ledger";
import { resolveActor } from "@/server/auth/actor";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound, Unauthenticated } from "@/server/domain/errors";
import {
  recordAdjustment,
  recordCommissionPayment,
  recordPayout,
  setDefaultCommissionRate,
} from "@/server/domain/ledger";
import {
  recordAdjustmentAction,
  recordCommissionPaymentAction,
  recordPayoutAction,
  setDefaultCommissionRateAction,
} from "./ledger";

const ADMIN: Actor = {
  userId: "00000000-0000-4000-8000-000000000001",
  orgId: "platform-org",
  orgType: "platform",
  role: "owner",
};
const SUPPLIER_ID = "supplier-org-a";
/** Stands for the Drizzle transaction: the wrappers only hand it on. */
const TX = { tx: true };

function recorded(
  type: RecordedLedgerEntry["entry"]["type"],
  amountCents: number,
  balanceCents: number,
): RecordedLedgerEntry {
  return {
    entry: {
      id: 1,
      type,
      amountCents,
      description: "x",
      reference: null,
      subOrderId: null,
      subOrderNumber: null,
      createdAt: "2026-12-03T10:00:00.000Z",
    },
    balanceCents,
  };
}

beforeEach(() => {
  vi.mocked(resolveActor).mockReset().mockResolvedValue(ADMIN);
  vi.mocked(withTx)
    .mockReset()
    .mockImplementation(((_actor: Actor, run: (tx: unknown) => unknown) =>
      run(TX)) as typeof withTx);
  vi.mocked(recordPayout).mockReset();
  vi.mocked(recordAdjustment).mockReset();
  vi.mocked(recordCommissionPayment).mockReset();
  vi.mocked(setDefaultCommissionRate).mockReset();
});

describe("recordPayoutAction", () => {
  const input = {
    supplierId: SUPPLIER_ID,
    amountCents: 5_000,
    reference: "IZV-12",
  };

  it("calls recordPayout in the actor's transaction and answers the new balance only", async () => {
    vi.mocked(recordPayout).mockResolvedValue(
      recorded("payout", -5_000, 6_300),
    );

    const result = await recordPayoutAction(input);

    expect(withTx).toHaveBeenCalledTimes(1);
    expect(vi.mocked(withTx).mock.calls[0]![0]).toBe(ADMIN);
    expect(recordPayout).toHaveBeenCalledTimes(1);
    expect(recordPayout).toHaveBeenCalledWith(TX, ADMIN, input);
    expect(result.data).toEqual({ balanceCents: 6_300 });
  });

  it("answers a payout above the balance as a CONFLICT with its reason", async () => {
    vi.mocked(recordPayout).mockRejectedValue(
      new Conflict("Too large.", { reason: "PAYOUT_EXCEEDS_BALANCE" }),
    );
    const result = await recordPayoutAction(input);
    expect(result.serverError).toEqual({
      ok: false,
      code: "CONFLICT",
      message: "Too large.",
      reason: "PAYOUT_EXCEEDS_BALANCE",
    });
  });

  it("answers an id that is not a supplier as NOT_FOUND", async () => {
    vi.mocked(recordPayout).mockRejectedValue(new NotFound());
    const result = await recordPayoutAction(input);
    expect(result.serverError).toMatchObject({ code: "NOT_FOUND" });
  });

  it("without a session nothing is opened or recorded", async () => {
    vi.mocked(resolveActor).mockRejectedValue(new Unauthenticated());
    const result = await recordPayoutAction(input);
    expect(result.serverError).toMatchObject({ code: "UNAUTHENTICATED" });
    expect(withTx).not.toHaveBeenCalled();
    expect(recordPayout).not.toHaveBeenCalled();
  });

  it.each([
    ["a fraction of a cent", { ...input, amountCents: 50.5 }],
    ["an amount as text", { ...input, amountCents: "5000" }],
    ["zero", { ...input, amountCents: 0 }],
    ["a negative amount", { ...input, amountCents: -5_000 }],
    ["an unknown key", { ...input, actorOrgId: "platform-org" }],
  ])("rejects %s before recordPayout is called", async (_, bad) => {
    const result = await recordPayoutAction(
      bad as Parameters<typeof recordPayoutAction>[0],
    );
    expect(result.validationErrors).toBeDefined();
    expect(withTx).not.toHaveBeenCalled();
    expect(recordPayout).not.toHaveBeenCalled();
  });
});

describe("recordAdjustmentAction", () => {
  it.each([
    ["in the supplier's favour", 2_500],
    ["against the supplier", -2_500],
  ])("passes an adjustment %s with its sign", async (_, amountCents) => {
    const input = {
      supplierId: SUPPLIER_ID,
      amountCents,
      description: "Ispravka po reklamaciji",
    };
    vi.mocked(recordAdjustment).mockResolvedValue(
      recorded("adjustment", amountCents, amountCents),
    );

    const result = await recordAdjustmentAction(input);

    expect(recordAdjustment).toHaveBeenCalledWith(TX, ADMIN, input);
    expect(result.data).toEqual({ balanceCents: amountCents });
  });

  it.each([
    ["zero", { amountCents: 0, description: "x" }],
    ["a missing reason", { amountCents: 100 }],
    ["an empty reason", { amountCents: 100, description: "   " }],
    ["a float", { amountCents: 0.1, description: "x" }],
  ])("rejects %s before recordAdjustment is called", async (_, bad) => {
    const result = await recordAdjustmentAction({
      supplierId: SUPPLIER_ID,
      ...bad,
    } as Parameters<typeof recordAdjustmentAction>[0]);
    expect(result.validationErrors).toBeDefined();
    expect(recordAdjustment).not.toHaveBeenCalled();
  });
});

describe("recordCommissionPaymentAction", () => {
  const input = { supplierId: SUPPLIER_ID, amountCents: 400 };

  it("calls recordCommissionPayment and answers the new balance only", async () => {
    vi.mocked(recordCommissionPayment).mockResolvedValue(
      recorded("commission_payment", 400, 0),
    );

    const result = await recordCommissionPaymentAction(input);

    expect(recordCommissionPayment).toHaveBeenCalledWith(TX, ADMIN, input);
    expect(result.data).toEqual({ balanceCents: 0 });
  });

  it("rejects a negative amount before the service is called", async () => {
    const result = await recordCommissionPaymentAction({
      ...input,
      amountCents: -400,
    });
    expect(result.validationErrors).toBeDefined();
    expect(recordCommissionPayment).not.toHaveBeenCalled();
  });
});

describe("setDefaultCommissionRateAction", () => {
  it("calls setDefaultCommissionRate and answers the rate", async () => {
    vi.mocked(setDefaultCommissionRate).mockResolvedValue({ rateBps: 850 });

    const result = await setDefaultCommissionRateAction({ rateBps: 850 });

    expect(setDefaultCommissionRate).toHaveBeenCalledWith(TX, ADMIN, {
      rateBps: 850,
    });
    expect(result.data).toEqual({ rateBps: 850 });
  });

  it("answers a non-platform caller's NotFound as NOT_FOUND", async () => {
    vi.mocked(setDefaultCommissionRate).mockRejectedValue(new NotFound());
    const result = await setDefaultCommissionRateAction({ rateBps: 850 });
    expect(result.serverError).toMatchObject({ code: "NOT_FOUND" });
  });

  it.each([
    ["above 100 %", { rateBps: 10_001 }],
    ["negative", { rateBps: -1 }],
    ["a fraction of a basis point", { rateBps: 8.5 }],
    ["a supplier id slipped in", { rateBps: 800, supplierId: SUPPLIER_ID }],
  ])("rejects a rate %s before the service is called", async (_, bad) => {
    const result = await setDefaultCommissionRateAction(
      bad as Parameters<typeof setDefaultCommissionRateAction>[0],
    );
    expect(result.validationErrors).toBeDefined();
    expect(setDefaultCommissionRate).not.toHaveBeenCalled();
  });
});
