/**
 * The checkout view (D9-B1b) against a real Postgres (RLS on) and the REAL mock supplier API (mock-services' own HTTP
 * server on a random port). The cart is filled through the cart services, as the buyer.
 *
 *   Alfa  (API up):        AL-OK 50 in stock · AL-SHORT 2 in stock (the buyer wants 4)
 *   Beta  (API up):        BE-1 (the mock's default stock) — buyer A has an ACTIVE contract with Beta
 *   Delta (API down, 503): DE-1
 *   Sigma (approved, then suspended): SI-1 — its line becomes unavailable and leaves the checkout
 */
import { randomBytes, randomInt } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "@/env.core";
import type { CheckoutGroup } from "@/lib/schemas/checkout";
import { createMockServer } from "@/mock-services/http";
import { createStockStore } from "@/mock-services/stock-store";
import { getCheckout } from "@/server/checkout/checkout";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { addCartItem } from "@/server/domain/cart";
import { NotFound } from "@/server/domain/errors";
import { createLogger } from "@/server/logger";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { products, orgProfiles, categories, supplierAgreements } = schema;

const run = randomBytes(4).toString("hex");
const buyerA = `t_coA_${run}`;
const buyerB = `t_coB_${run}`;
const alfa = `t_coAlfa_${run}`;
const beta = `t_coBeta_${run}`;
const delta = `t_coDelta_${run}`;
const sigma = `t_coSigma_${run}`;
const orgIds = [buyerA, buyerB, alfa, beta, delta, sigma];
const NAMES: Record<string, string> = {
  [alfa]: "Alfa d.o.o.",
  [beta]: "Beta d.o.o.",
  [delta]: "Delta d.o.o.",
  [sigma]: "Sigma d.o.o.",
};
const sku = (label: string) => `${label}-${run}`;

const actor = (orgId: string, orgType: Actor["orgType"]): Actor => ({
  userId: `u_${orgId}`,
  orgId,
  orgType,
  role: "owner",
});
const aOwner = actor(buyerA, "buyer");
const bOwner = actor(buyerB, "buyer");
const userIds = [aOwner.userId, bOwner.userId, `u_${beta}`];

const KEY = `checkout-test-key-${run}`;
const behaviour = { [delta]: { mode: "down" as const } };
const store = createStockStore({
  seed: {
    [alfa]: [
      { sku: sku("AL-OK"), startingQty: 50 },
      { sku: sku("AL-SHORT"), startingQty: 2 },
    ],
  },
  defaultQty: 100,
  behaviour,
});
const quiet = createLogger({
  level: "error",
  destination: new Writable({ write: (_c, _e, done) => done() }),
});
const mock = createMockServer({
  supplierApiKey: KEY,
  behaviour,
  store,
  log: quiet,
});
const urlOf = (server: Server) =>
  `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const p: Record<string, string> = {};
const groupOf = (groups: CheckoutGroup[], supplierOrgId: string) =>
  groups.find((g) => g.supplierOrgId === supplierOrgId);

beforeAll(async () => {
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("SUPPLIER_API_URL", urlOf(mock));
  vi.stubEnv("SUPPLIER_API_KEY", KEY);

  const now = new Date();
  await owner
    .insert(schema.user)
    .values(
      userIds.map((id) => ({ id, name: id, email: `${id}@example.test` })),
    );
  // The organization slug is the supplier's external code at the stock API.
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: id in NAMES ? ("supplier" as const) : ("buyer" as const),
      status: "approved" as const,
      legalName: NAMES[id] ?? `Kupac ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  const [category] = await owner
    .insert(categories)
    .values({ path: `tco_${run}`, slug: `tco-${run}`, name: "Kat", depth: 1 })
    .returning({ id: categories.id });
  const add = async (label: string, supplierOrgId: string, price: number) => {
    const [row] = await owner
      .insert(products)
      .values({
        supplierOrgId,
        categoryId: category!.id,
        sku: sku(label),
        name: `Proizvod ${label}`,
        basePriceCents: price,
        vatRateBps: 2100,
        status: "active",
      })
      .returning({ id: products.id });
    p[label] = row!.id;
  };
  await add("AL-OK", alfa, 1000);
  await add("AL-SHORT", alfa, 333);
  await add("BE-1", beta, 2500);
  await add("DE-1", delta, 700);
  await add("SI-1", sigma, 100);
  await owner.insert(supplierAgreements).values({
    buyerOrgId: buyerA,
    supplierOrgId: beta,
    status: "active",
    paymentTermDays: 30,
    requestedByUserId: aOwner.userId,
    decidedByUserId: `u_${beta}`,
    decidedAt: now,
  });

  for (const [label, quantity] of [
    ["AL-OK", 2],
    ["AL-SHORT", 4],
    ["BE-1", 1],
    ["DE-1", 1],
    ["SI-1", 1],
  ] as const) {
    await withTx(aOwner, (tx) =>
      addCartItem(tx, aOwner, { productId: p[label]!, quantity }),
    );
  }
  // Sigma is suspended after the line went in: the line is now unavailable.
  await owner
    .update(orgProfiles)
    .set({ status: "suspended" })
    .where(eq(orgProfiles.organizationId, sigma));
});

afterAll(async () => {
  const ids = sql.join(
    orgIds.map((o) => sql`${o}`),
    sql`, `,
  );
  await owner.execute(
    sql`delete from cart_items where buyer_org_id in (${ids})`,
  );
  await owner.execute(sql`delete from carts where buyer_org_id in (${ids})`);
  await owner.execute(
    sql`delete from supplier_agreements where buyer_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from products where supplier_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`tco_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(inArray(schema.user.id, userIds));
  vi.unstubAllEnvs();
  await new Promise((resolve) => mock.close(resolve));
  await ownerPool.end();
  await closeDb();
});

describe("getCheckout", () => {
  it("the cart's groups with VAT per line, contract state and modes; the suspended supplier's line is left out", async () => {
    const view = await getCheckout(aOwner);
    expect(view.groups.map((g) => g.supplierName)).toEqual([
      "Alfa d.o.o.",
      "Beta d.o.o.",
      "Delta d.o.o.",
    ]);
    const alfaGroup = groupOf(view.groups, alfa)!;
    expect(
      alfaGroup.lines.map((l) => [l.sku, l.quantity, l.netCents, l.vatCents]),
    ).toEqual([
      [sku("AL-OK"), 2, 2000, 420],
      [sku("AL-SHORT"), 4, 1332, 280], // 1332 × 21 % = 279.72 → 280
    ]);
    expect([
      alfaGroup.netCents,
      alfaGroup.vatCents,
      alfaGroup.grossCents,
    ]).toEqual([3332, 700, 4032]);
    expect(groupOf(view.groups, beta)).toMatchObject({
      agreement: { status: "active", paymentTermDays: 30 },
      modes: ["direct", "platform"],
    });
    expect(groupOf(view.groups, alfa)!.modes).toEqual(["platform"]);
    expect(view.grossCents).toBe(
      view.groups.reduce((sum, g) => sum + g.grossCents, 0),
    );
    expect(JSON.stringify(view)).not.toContain(p["SI-1"]!);
  });

  it("asks every supplier: short stock → out_of_stock, API down → unknown, enough → ok", async () => {
    const view = await getCheckout(aOwner);
    expect(
      view.groups.map((g) => [
        g.supplierOrgId,
        g.availability,
        g.lines.map((l) => l.stock),
      ]),
    ).toEqual([
      [alfa, "out_of_stock", ["ok", "insufficient"]],
      [beta, "ok", ["ok"]],
      [delta, "unknown", ["unknown"]],
    ]);
  });

  it("another buyer's checkout has nothing of A's cart; a supplier has no checkout", async () => {
    expect((await getCheckout(bOwner)).groups).toEqual([]);
    await expect(getCheckout(actor(alfa, "supplier"))).rejects.toBeInstanceOf(
      NotFound,
    );
  });
});

describe("getCheckout when the stock API hangs", () => {
  let hanging: Server;

  beforeAll(async () => {
    // Accepts the connection and never answers.
    hanging = createServer(() => undefined);
    await new Promise<void>((resolve) =>
      hanging.listen(0, "127.0.0.1", resolve),
    );
    vi.stubEnv("SUPPLIER_API_URL", urlOf(hanging));
  });

  afterAll(async () => {
    vi.stubEnv("SUPPLIER_API_URL", urlOf(mock));
    hanging.closeAllConnections();
    await new Promise((resolve) => hanging.close(resolve));
  });

  it("gives up after the checkout timeout (asking all suppliers at once): every group unknown, nothing fails", async () => {
    const started = Date.now();
    const view = await getCheckout(aOwner);
    const took = Date.now() - started;
    expect(view.groups.map((g) => g.availability)).toEqual([
      "unknown",
      "unknown",
      "unknown",
    ]);
    // Three suppliers asked one after the other would take ≥ 7.5 s.
    expect(took).toBeGreaterThanOrEqual(2_400);
    expect(took).toBeLessThan(5_000);
  }, 15_000);
});
