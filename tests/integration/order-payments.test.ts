/**
 * `getOrderPayments` (payment.view) against a real Postgres with RLS on: the platform reads every order's card
 * attempts, a buyer only its own, another buyer's order is NotFound, an order without attempts is an empty list.
 *
 * Orders and attempts are inserted directly as the owner (starting and recording payments is tested in
 * place-order.test.ts and payment-callback.test.ts): a read test needs exact statuses, amounts and times. No sub-orders
 * or lines: the query reads only `orders` (for the scope) and `payments`.
 *
 *   buyer A  order A1: declined attempt (−2 h, insufficient funds), then succeeded attempt with 5,00 € refunded (−1 h)
 *            order A2: no attempts (a direct-only order)
 *   buyer B  order B1: one pending attempt
 */
import { randomBytes, randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { getOrderPayments } from "@/server/domain/payments";
import { outcomeOf } from "@/server/domain/testing/authz-harness";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { orders, payments } = schema;

const run = randomBytes(4).toString("hex");
const buyerA = `t_opA_${run}`;
const buyerB = `t_opB_${run}`;
const supplier = `t_opS_${run}`;
const orgIds = [buyerA, buyerB, supplier];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const aMember = actor(buyerA, "buyer", "member");
const bOwner = actor(buyerB, "buyer");
const supplierOwner = actor(supplier, "supplier");
const platform = actor(`t_opP_${run}`, "platform");
const placers = [actor(buyerA, "buyer"), bOwner];

const id = { a1: randomUUID(), a2: randomUUID(), b1: randomUUID() };
const orderIds = [id.a1, id.a2, id.b1];

const snapshot = {
  legal_name: "Test d.o.o.",
  tax_id: "02000001",
  vat_number: null,
  address_line: "Ulica 1",
  city: "Podgorica",
  postal_code: "81000",
  country: "ME",
};

beforeAll(async () => {
  const now = Date.now();
  const at = (minutes: number) => new Date(now - minutes * 60_000);
  await owner.insert(schema.user).values(
    placers.map((p) => ({
      id: p.userId,
      name: p.userId,
      email: `${p.userId.toLowerCase()}@example.test`,
    })),
  );
  await owner.insert(schema.organization).values(
    orgIds.map((org) => ({
      id: org,
      name: org,
      slug: org,
      createdAt: new Date(now),
    })),
  );
  const order = (orderId: string, buyer: string) => ({
    id: orderId,
    number: `ORD-2026-T${run}-${orderId.slice(0, 4)}`,
    buyerOrgId: buyer,
    placedByUserId: actor(buyer, "buyer").userId,
    idempotencyKey: randomUUID(),
    requestHash: "test",
    buyerSnapshot: snapshot,
    deliverySnapshot: snapshot,
    netCents: 1000,
    vatCents: 210,
    grossCents: 1210,
  });
  await owner
    .insert(orders)
    .values([order(id.a1, buyerA), order(id.a2, buyerA), order(id.b1, buyerB)]);
  const attempt = (
    orderId: string,
    buyer: string,
    status: "pending" | "succeeded" | "failed",
    minutesAgo: number,
    refundedCents = 0,
  ) => ({
    orderId,
    buyerOrgId: buyer,
    idempotencyKey: randomUUID(),
    providerRef: `t_${run}_${randomUUID()}`,
    status,
    amountCents: 1210,
    refundedCents,
    createdAt: at(minutesAgo),
  });
  await owner.insert(payments).values([
    attempt(id.a1, buyerA, "succeeded", 60, 500),
    {
      ...attempt(id.a1, buyerA, "failed", 120),
      failureCode: "insufficient_funds" as const,
    },
    attempt(id.b1, buyerB, "pending", 30),
  ]);
});

afterAll(async () => {
  await owner.delete(payments).where(inArray(payments.orderId, orderIds));
  await owner.delete(orders).where(inArray(orders.id, orderIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(
    inArray(
      schema.user.id,
      placers.map((p) => p.userId),
    ),
  );
  await ownerPool.end();
  await closeDb();
});

describe("getOrderPayments", () => {
  it("the platform reads another buyer's attempts, oldest first, with status, amount, refund, reason and time", async () => {
    const { attempts } = await withTx(platform, (tx) =>
      getOrderPayments(tx, platform, { orderId: id.a1 }),
    );
    expect(
      attempts.map((a) => [
        a.status,
        a.amountCents,
        a.refundedCents,
        a.failureCode,
      ]),
    ).toEqual([
      ["failed", 1210, 0, "insufficient_funds"],
      ["succeeded", 1210, 500, null],
    ]);
    expect(Date.parse(attempts[0]!.createdAt)).toBeLessThan(
      Date.parse(attempts[1]!.createdAt),
    );
    // Never the gateway's reference or the idempotency key.
    expect(Object.keys(attempts[0]!).sort()).toEqual([
      "amountCents",
      "createdAt",
      "failureCode",
      "id",
      "refundedCents",
      "status",
    ]);
  });

  it("a buyer (any member) reads its own order's attempts", async () => {
    const { attempts } = await withTx(aMember, (tx) =>
      getOrderPayments(tx, aMember, { orderId: id.a1 }),
    );
    expect(attempts).toHaveLength(2);
  });

  it("an order without attempts is an empty list, not NotFound", async () => {
    for (const who of [aMember, platform]) {
      const result = await withTx(who, (tx) =>
        getOrderPayments(tx, who, { orderId: id.a2 }),
      );
      expect(result).toEqual({ attempts: [] });
    }
  });

  it("another buyer's order, an unknown order and any supplier are NotFound (404)", async () => {
    expect(
      await outcomeOf(() =>
        withTx(bOwner, (tx) =>
          getOrderPayments(tx, bOwner, { orderId: id.a1 }),
        ),
      ),
    ).toBe("not_found");
    expect(
      await outcomeOf(() =>
        withTx(platform, (tx) =>
          getOrderPayments(tx, platform, {
            orderId: "00000000-0000-4000-8000-000000000001",
          }),
        ),
      ),
    ).toBe("not_found");
    expect(
      await outcomeOf(() =>
        withTx(supplierOwner, (tx) =>
          getOrderPayments(tx, supplierOwner, { orderId: id.b1 }),
        ),
      ),
    ).toBe("not_found");
  });
});
