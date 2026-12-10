/**
 * The seed against a real, migrated database (D3-B1): what it creates, that every demo user can really
 * sign in with the seed password, that the demo products exist (D8-A3) and the demo contract is active
 * (D8-A1), that the demo products get their dummy images in the bucket with a queued resize job (D10-A4), the demo
 * orders in their states (D12-B3), that a second run changes nothing, that real image files replace only the seed's
 * own dummies and are never used on production (issue 313),
 * that it works with registration closed, and that production refuses a missing password before touching
 * anything.
 */
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { count, eq, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "@/env.core";
import { isValidIban, normalizeIban } from "@/lib/schemas/company";
import { getAuth } from "@/server/auth/auth";
import { closeDb } from "@/server/db/client";
import { stopWebBoss } from "@/server/jobs/boss";
import { processImageResize } from "@/server/jobs/image-resize";
import { storage } from "@/server/storage";
import { IMAGE_WIDTHS, productImageKey } from "@/server/storage/keys";
import * as schema from "@/server/db/schema";
import { DEMO_ORGS, demoUsers } from "@/server/db/seed/demo-data";
import { ensureDemoUser } from "@/server/db/seed/demo";
import {
  DEMO_PRODUCTS,
  demoProductStatus,
} from "@/server/db/seed/product-data";
import { DEMO_ORDERS } from "@/server/db/seed/orders";
import { DEMO_BUYER_PRICE, DEMO_PRICE_TIERS } from "@/server/db/seed/prices";
import { runSeed } from "@/server/db/seed/run";

const {
  user,
  session,
  organization,
  member,
  orgProfiles,
  supplierProfiles,
  buyerLocations,
} = schema;

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });

const PASSWORD = "Seed-test-pw-1!";
const ORIGIN = "http://localhost:3000";

const demoUserCount = async () =>
  (
    await owner
      .select({ n: count() })
      .from(user)
      .where(like(user.email, "%@demo.local"))
  )[0]!.n;

const orgBySlug = async (key: string) => {
  const [row] = await owner
    .select()
    .from(organization)
    .where(eq(organization.slug, `demo-${key}`));
  return row!;
};

/** Products of one demo supplier as `SKU → status`, read as the owner (no RLS). */
const demoProductsOf = async (key: string) => {
  const rows = await owner
    .select({ sku: schema.products.sku, status: schema.products.status })
    .from(schema.products)
    .where(eq(schema.products.supplierOrgId, (await orgBySlug(key)).id));
  return Object.fromEntries(rows.map((r) => [r.sku, r.status]));
};

const demoProductTotal = Object.values(DEMO_PRODUCTS).flat().length;
/** The seed products that get a dummy image: every one that is not archived. */
const demoImageTotal = Object.values(DEMO_PRODUCTS)
  .flat()
  .filter((p) => demoProductStatus(p) !== "archived").length;

/** Every image of a demo product (by SKU), read as the owner (no RLS). */
const demoImages = async () =>
  owner
    .select({
      id: schema.productImages.id,
      sku: schema.products.sku,
      productStatus: schema.products.status,
      status: schema.productImages.status,
      contentType: schema.productImages.contentType,
      originalKey: schema.productImages.originalKey,
    })
    .from(schema.productImages)
    .innerJoin(
      schema.products,
      eq(schema.products.id, schema.productImages.productId),
    )
    .innerJoin(organization, eq(organization.id, schema.products.supplierOrgId))
    .where(like(organization.slug, "demo-%"));

/** Every contract of the demo hotel, read as the owner (no RLS). */
const demoAgreements = async () =>
  owner
    .select({
      status: schema.supplierAgreements.status,
      paymentTermDays: schema.supplierAgreements.paymentTermDays,
    })
    .from(schema.supplierAgreements)
    .where(
      eq(
        schema.supplierAgreements.buyerOrgId,
        (await orgBySlug("buyer-hotel")).id,
      ),
    );

let first: Awaited<ReturnType<typeof runSeed>>;

beforeAll(async () => {
  first = await runSeed({ appEnv: "local", password: PASSWORD });
});

afterAll(async () => {
  await ownerPool.end();
  await stopWebBoss(); // the seed's product services enqueue search syncs (D7-B1b)
  await closeDb();
});

describe("first run on an empty database", () => {
  it("creates 11 users and 12 organizations", () => {
    expect(first.usersCreated).toBe(demoUsers().length);
    expect(first.usersCreated).toBe(11);
    expect(first.organizationsCreated).toBe(DEMO_ORGS.length);
    expect(first.organizationsCreated).toBe(12);
  });

  it("seeds the platform settings (they may already exist from an earlier test file)", async () => {
    const rows = await owner
      .select({ key: schema.settings.key })
      .from(schema.settings);
    expect(rows.map((r) => r.key).sort()).toEqual([
      "default_commission_bps",
      "invoice_due_days",
      "platform_company",
      "vat_rates_bps",
    ]);
  });

  it("leaves no live session behind (sign-up opens one, the seed removes it)", async () => {
    const rows = await owner
      .select({ n: count() })
      .from(session)
      .innerJoin(user, eq(user.id, session.userId))
      .where(like(user.email, "%@demo.local"));
    expect(rows[0]!.n).toBe(0);
  });

  it("makes one platform organization, the buyers and suppliers as listed, all approved", async () => {
    const rows = await owner
      .select({
        type: orgProfiles.type,
        status: orgProfiles.status,
        n: count(),
      })
      .from(orgProfiles)
      .innerJoin(organization, eq(organization.id, orgProfiles.organizationId))
      .where(like(organization.slug, "demo-%"))
      .groupBy(orgProfiles.type, orgProfiles.status);
    expect(rows).toEqual(
      expect.arrayContaining([
        { type: "platform", status: "approved", n: 1 },
        { type: "supplier", status: "approved", n: 8 }, // A, B, C, D, E, F, G + the multi-user's supplier
        { type: "buyer", status: "approved", n: 3 }, // hotel, café + the multi-user's buyer
      ]),
    );
    expect(rows).toHaveLength(3);
  });

  it("gives supplier C a 650 bps commission override and A / B the platform default", async () => {
    const override = async (key: string) => {
      const org = await orgBySlug(key);
      const [row] = await owner
        .select({ bps: supplierProfiles.commissionOverrideBps })
        .from(supplierProfiles)
        .where(eq(supplierProfiles.organizationId, org.id));
      return row!.bps;
    };
    expect(await override("supplier-a")).toBeNull();
    expect(await override("supplier-b")).toBeNull();
    expect(await override("supplier-c")).toBe(650);
  });

  it("stores every demo supplier with a valid IBAN (#82)", async () => {
    const suppliers = DEMO_ORGS.filter((o) => o.type === "supplier");
    expect(suppliers).toHaveLength(8);
    for (const { key, iban } of suppliers) {
      const [row] = await owner
        .select({ iban: supplierProfiles.iban })
        .from(supplierProfiles)
        .where(eq(supplierProfiles.organizationId, (await orgBySlug(key)).id));
      expect(row!.iban, key).toBe(iban);
      expect(isValidIban(normalizeIban(row!.iban!)), key).toBe(true);
    }
  });

  it("gives every buyer exactly one default delivery location", async () => {
    for (const key of ["buyer-hotel", "buyer-cafe", "multi-buyer"]) {
      const org = await orgBySlug(key);
      const rows = await owner
        .select({ isDefault: buyerLocations.isDefault })
        .from(buyerLocations)
        .where(eq(buyerLocations.organizationId, org.id));
      expect(rows, key).toEqual([{ isDefault: true }]);
    }
  });

  it("puts the multi-organization user into a buyer and a supplier of the same company", async () => {
    const [u] = await owner
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, "multi@demo.local"));
    const rows = await owner
      .select({
        role: member.role,
        type: orgProfiles.type,
        taxId: orgProfiles.taxId,
      })
      .from(member)
      .innerJoin(
        orgProfiles,
        eq(orgProfiles.organizationId, member.organizationId),
      )
      .where(eq(member.userId, u!.id));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.type).sort()).toEqual(["buyer", "supplier"]);
    expect(new Set(rows.map((r) => r.taxId)).size).toBe(1);
    expect(rows.every((r) => r.role === "owner")).toBe(true);
  });
});

describe("demo accounts", () => {
  it("every demo user signs in with the seed password, into the right organization", async () => {
    for (const org of DEMO_ORGS) {
      // The multi user's first membership is the buyer, so a new session starts there.
      if (org.key === "multi-supplier") continue;
      const res = await getAuth().api.signInEmail({
        body: { email: org.owner.email, password: PASSWORD },
      });
      const [row] = await owner
        .select({ active: session.activeOrganizationId })
        .from(session)
        .where(eq(session.token, res.token));
      expect(row!.active, org.owner.email).toBe((await orgBySlug(org.key)).id);
    }
  });

  it("rejects a wrong password (so the sign-in test above proves the password)", async () => {
    await expect(
      getAuth().api.signInEmail({
        body: { email: "admin@demo.local", password: "not-the-password-1" },
      }),
    ).rejects.toThrow();
  });
});

describe("generated demo products (D8-A3)", () => {
  it("creates every product of the data, once", () => {
    expect(first.productsCreated).toBe(demoProductTotal);
    expect(demoProductTotal).toBe(115);
  });

  it("stores every electronic device at the standard VAT rate, sold per piece (decision 016)", async () => {
    const rows = await owner
      .select({ vat: schema.products.vatRateBps, unit: schema.products.unit })
      .from(schema.products)
      .where(
        eq(schema.products.supplierOrgId, (await orgBySlug("supplier-g")).id),
      );
    expect(rows).toHaveLength(11);
    expect(new Set(rows.map((r) => r.vat))).toEqual(new Set([2100]));
    expect(new Set(rows.map((r) => r.unit))).toEqual(new Set(["piece"]));
  });

  it("stores every piece of furniture at the standard VAT rate, sold per piece (decision 016)", async () => {
    const rows = await owner
      .select({ vat: schema.products.vatRateBps, unit: schema.products.unit })
      .from(schema.products)
      .where(
        eq(schema.products.supplierOrgId, (await orgBySlug("supplier-f")).id),
      );
    expect(rows).toHaveLength(11);
    expect(new Set(rows.map((r) => r.vat))).toEqual(new Set([2100]));
    expect(new Set(rows.map((r) => r.unit))).toEqual(new Set(["piece"]));
  });

  it("stores every drink at the standard VAT rate, alcohol included (decision 016)", async () => {
    const rows = await owner
      .select({ vat: schema.products.vatRateBps })
      .from(schema.products)
      .where(
        eq(schema.products.supplierOrgId, (await orgBySlug("supplier-e")).id),
      );
    expect(rows).toHaveLength(11);
    expect(new Set(rows.map((r) => r.vat))).toEqual(new Set([2100]));
  });

  it("stores the reduced VAT rate on dairy and the standard one on other food (decision 016)", async () => {
    const rows = await owner
      .select({ sku: schema.products.sku, vat: schema.products.vatRateBps })
      .from(schema.products)
      .where(
        eq(schema.products.supplierOrgId, (await orgBySlug("supplier-d")).id),
      );
    const vat = Object.fromEntries(rows.map((r) => [r.sku, r.vat]));
    expect(vat["DT-5003"]).toBe(700); // milk
    expect(vat["DT-5006"]).toBe(700); // flour
    expect(vat["DT-5001"]).toBe(2100); // meat
    expect(vat["DT-5007"]).toBe(2100); // rice
  });

  it.each(Object.keys(DEMO_PRODUCTS))(
    "%s has exactly its SKUs, each in its target status",
    async (key) => {
      expect(await demoProductsOf(key)).toEqual(
        Object.fromEntries(
          DEMO_PRODUCTS[key]!.map((p) => [p.sku, demoProductStatus(p)]),
        ),
      );
    },
  );

  it("stores what the services validated: category, net price, VAT, attributes", async () => {
    const [row] = await owner
      .select()
      .from(schema.products)
      .where(eq(schema.products.sku, "SS-2004"));
    expect(row).toMatchObject({
      supplierOrgId: (await orgBySlug("supplier-b")).id,
      name: "Čaša za crno vino Morača Staklo Vranac 450 ml, kutija 6 kom",
      unit: "box",
      basePriceCents: 1680,
      vatRateBps: 2100,
      attributes: { material: "glass", volume_ml: 450, glass_type: "wine" },
    });
  });
});

describe("dummy images of the demo products (D10-A4)", () => {
  it("gives every non-archived demo product exactly one pending PNG, and archived ones none", async () => {
    expect(first.imagesAttached).toBe(demoImageTotal);
    const images = await demoImages();
    expect(images).toHaveLength(demoImageTotal);
    expect(new Set(images.map((i) => i.sku)).size).toBe(demoImageTotal);
    for (const image of images) {
      expect(image.productStatus, image.sku).not.toBe("archived");
      expect(image.status, image.sku).toBe("pending");
      expect(image.contentType, image.sku).toBe("image/png");
    }
  });

  it("stores each original in the bucket and queues one image.resize job per image", async () => {
    const images = await demoImages();
    for (const image of images) {
      expect(await storage.head(image.originalKey), image.sku).not.toBeNull();
    }
    const jobs = await owner.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job where name = 'image.resize' and data->>'imageId' in (${sql.join(
        images.map((i) => sql`${i.id}`),
        sql`, `,
      )})`,
    );
    expect(jobs.rows[0]!.n).toBe(images.length);
  });

  it("the image job turns a seeded original into the three WebP sizes", async () => {
    const [image] = (await demoImages()).filter((i) => i.sku === "SS-2003");
    await processImageResize({ imageId: image!.id });
    const [row] = await owner
      .select({
        status: schema.productImages.status,
        width: schema.productImages.width,
        height: schema.productImages.height,
      })
      .from(schema.productImages)
      .where(eq(schema.productImages.id, image!.id));
    expect(row).toEqual({ status: "ready", width: 1600, height: 1200 });
    for (const width of IMAGE_WIDTHS) {
      expect(
        await storage.head(productImageKey(image!.id, width)),
        String(width),
      ).not.toBeNull();
    }
  });
});

describe("the demo contract (through the contract services)", () => {
  it("is one ACTIVE contract between the demo hotel and supplier A, decided by the supplier's owner", async () => {
    expect(first.agreementsCreated).toBe(1);
    expect(await demoAgreements()).toEqual([
      { status: "active", paymentTermDays: 30 },
    ]);
    const [row] = await owner
      .select()
      .from(schema.supplierAgreements)
      .where(
        eq(
          schema.supplierAgreements.buyerOrgId,
          (await orgBySlug("buyer-hotel")).id,
        ),
      );
    expect(row).toMatchObject({
      supplierOrgId: (await orgBySlug("supplier-a")).id,
    });
    expect(row!.decidedByUserId).not.toBeNull();
    expect(row!.requestedByUserId).not.toBe(row!.decidedByUserId);
  });
});

/** Supplier A's demo prices, read as the owner: `SKU → [min quantity, cents]` and the buyer prices as rows. */
async function demoPrices() {
  const supplierA = (await orgBySlug("supplier-a")).id;
  const tiers = await owner
    .select({
      sku: schema.products.sku,
      minQuantity: schema.priceTiers.minQuantity,
      unitPriceCents: schema.priceTiers.unitPriceCents,
    })
    .from(schema.priceTiers)
    .innerJoin(
      schema.products,
      eq(schema.products.id, schema.priceTiers.productId),
    )
    .where(eq(schema.priceTiers.supplierOrgId, supplierA))
    .orderBy(schema.products.sku, schema.priceTiers.minQuantity);
  const buyerPrices = await owner
    .select({
      sku: schema.products.sku,
      buyerOrgId: schema.buyerPrices.buyerOrgId,
      unitPriceCents: schema.buyerPrices.unitPriceCents,
      validTo: schema.buyerPrices.validTo,
    })
    .from(schema.buyerPrices)
    .innerJoin(
      schema.products,
      eq(schema.products.id, schema.buyerPrices.productId),
    )
    .where(eq(schema.buyerPrices.supplierOrgId, supplierA));
  return { tiers, buyerPrices };
}

describe("the demo prices (S1, through the price services)", () => {
  it("supplier A has tiers on two products and the hotel its own price on one", async () => {
    expect(first).toMatchObject({ priceTiersSeeded: 2, buyerPricesSeeded: 1 });
    const { tiers, buyerPrices } = await demoPrices();
    expect(tiers).toEqual(
      Object.entries(DEMO_PRICE_TIERS).flatMap(([sku, list]) =>
        list.map((t) => ({ sku, ...t })),
      ),
    );
    expect(buyerPrices).toEqual([
      {
        sku: DEMO_BUYER_PRICE.sku,
        buyerOrgId: (await orgBySlug("buyer-hotel")).id,
        unitPriceCents: DEMO_BUYER_PRICE.unitPriceCents,
        validTo: null,
      },
    ]);
  });
});

/** The demo orders (by idempotency key) with their sub-orders' statuses in number order, read as the owner. */
const demoOrders = async () => {
  const rows = await owner.execute<{
    key: string;
    status: string;
    payment: string;
    subs: string[];
    modes: string[];
    receipts: string;
    platform_gross: string;
    proformas: string;
  }>(sql`
    select o.idempotency_key as key, o.status, o.payment_status as payment,
           array_agg(s.status::text order by length(s.number), s.number) as subs,
           array_agg(s.mode::text order by length(s.number), s.number) as modes,
           (select coalesce(sum(amount_cents), 0) from order_payments p where p.order_id = o.id and p.type = 'receipt') as receipts,
           sum(s.gross_cents) filter (where s.mode = 'platform') as platform_gross,
           (select count(*) from proforma_invoices f where f.order_id = o.id) as proformas
      from orders o join sub_orders s on s.order_id = o.id
     where o.idempotency_key like 'seed-demo-order-%'
     group by o.id order by o.idempotency_key`);
  return rows.rows;
};

describe("demo orders (D12-B3, through createOrder and transitionSubOrder)", () => {
  it("creates the ten orders, each in its state and mode", async () => {
    expect(first.ordersCreated).toBe(DEMO_ORDERS.length);
    const rows = await demoOrders();
    expect(
      rows.map((r) => [r.key.slice(-2), r.status, r.payment, r.subs]),
    ).toEqual([
      ["01", "in_progress", "not_applicable", ["pending"]],
      ["02", "in_progress", "not_applicable", ["confirmed"]],
      ["03", "completed", "not_applicable", ["delivered"]],
      ["04", "cancelled", "not_applicable", ["cancelled"]],
      ["05", "in_progress", "unpaid", ["pending"]],
      ["06", "in_progress", "paid", ["shipped", "confirmed"]],
      ["07", "completed", "paid", ["delivered", "delivered"]],
      ["08", "completed", "paid", ["delivered"]],
      ["09", "cancelled", "not_applicable", ["cancelled"]],
      ["10", "in_progress", "paid", ["confirmed"]],
    ]);
  });

  it("a paid order has one receipt of exactly its card part; an order with a card part has its pro-forma", async () => {
    for (const r of await demoOrders()) {
      const card = r.modes.includes("platform");
      expect(Number(r.proformas), r.key).toBe(card ? 1 : 0);
      expect(Number(r.receipts), r.key).toBe(
        r.payment === "paid" ? Number(r.platform_gross) : 0,
      );
    }
  });

  it("the ledger agrees: every cancelled demo sub-order sums to 0", async () => {
    const res = await owner.execute<{ s: string }>(sql`
      select coalesce(sum(e.amount_cents), 0)::bigint as s
        from sub_orders s join orders o on o.id = s.order_id
        left join ledger_entries e on e.sub_order_id = s.id
       where o.idempotency_key like 'seed-demo-order-%' and s.status = 'cancelled'
       group by s.id`);
    expect(res.rows).toHaveLength(2);
    expect(res.rows.every((r) => Number(r.s) === 0)).toBe(true);
  });

  it("every status change is an event by the real actor (a supplier's or the buyer's owner), never the system", async () => {
    const res = await owner.execute<{ n: string; system: string }>(sql`
      select count(*) as n, count(*) filter (where e.actor_user_id is null) as system
        from sub_order_events e join sub_orders s on s.id = e.sub_order_id join orders o on o.id = s.order_id
       where o.idempotency_key like 'seed-demo-order-%' and e.from_status is not null`);
    // 1 + 3 + 1 + (2 + 1) + (3 + 3) + 3 + 1 + 1 status changes.
    expect(Number(res.rows[0]!.n)).toBe(19);
    expect(Number(res.rows[0]!.system)).toBe(0);

    // Order 09 is cancelled by its BUYER (Kafe Bar Lipa), order 04 by its supplier.
    const cancels = await owner.execute<{ key: string; actor: string }>(sql`
      select o.idempotency_key as key, e.actor_org_id as actor
        from sub_order_events e join sub_orders s on s.id = e.sub_order_id join orders o on o.id = s.order_id
       where o.idempotency_key like 'seed-demo-order-%' and e.to_status = 'cancelled'
       order by o.idempotency_key`);
    expect(cancels.rows).toEqual([
      { key: "seed-demo-order-04", actor: (await orgBySlug("supplier-a")).id },
      { key: "seed-demo-order-09", actor: (await orgBySlug("buyer-cafe")).id },
    ]);
  });

  it("a paid card part goes to its supplier (submission job), as after a real payment; an unpaid one does not", async () => {
    const res = await owner.execute<{
      key: string;
      payment: string;
      jobs: string;
    }>(sql`
      select o.idempotency_key as key, o.payment_status as payment,
             (select count(*) from pgboss.job j where j.name = 'supplier.submit' and j.data->>'subOrderId' = s.id::text) as jobs
        from sub_orders s join orders o on o.id = s.order_id
       where o.idempotency_key like 'seed-demo-order-%' and s.mode = 'platform'`);
    for (const r of res.rows) {
      expect(Number(r.jobs), r.key).toBe(r.payment === "paid" ? 1 : 0);
    }
  });
});

describe("running the seed again", () => {
  it("adds nothing, and never resets a password", async () => {
    const before = [
      await demoUserCount(),
      (await owner.select({ n: count() }).from(organization))[0]!.n,
    ];
    const second = await runSeed({
      appEnv: "local",
      password: "Another-pw-123!",
    });
    expect(second).toMatchObject({
      categoriesInserted: 0,
      attributesInserted: 0,
      categoriesRenamed: 0,
      categoriesReordered: 0,
      settingsInserted: 0,
      usersCreated: 0,
      organizationsCreated: 0,
      productsCreated: 0,
      imagesAttached: 0,
      agreementsCreated: 0,
      ordersCreated: 0,
      priceTiersSeeded: 0,
      buyerPricesSeeded: 0,
    });
    const after = [
      await demoUserCount(),
      (await owner.select({ n: count() }).from(organization))[0]!.n,
    ];
    expect(after).toEqual(before);
    // No duplicate products: still exactly the SKUs of the data.
    for (const key of Object.keys(DEMO_PRODUCTS)) {
      expect(Object.keys(await demoProductsOf(key))).toHaveLength(
        DEMO_PRODUCTS[key]!.length,
      );
    }
    // Still one image per product: nothing new in the bucket or the queue.
    expect(await demoImages()).toHaveLength(demoImageTotal);
    // Still the same ten demo orders, in the same states.
    expect(await demoOrders()).toHaveLength(DEMO_ORDERS.length);
    // Still the same demo prices.
    expect((await demoPrices()).tiers).toHaveLength(4);
    expect((await demoPrices()).buyerPrices).toHaveLength(1);
    // Still exactly one contract, still active.
    expect(await demoAgreements()).toEqual([
      { status: "active", paymentTermDays: 30 },
    ]);
    // The first password still works — the second run did not touch existing users.
    await getAuth().api.signInEmail({
      body: { email: "buyer-hotel@demo.local", password: PASSWORD },
    });
  });
});

describe("real product images (issue 313)", () => {
  let dir: string;
  let imagesDir: string;
  let scrapedDir: string;
  /** A non-archived generated product that a supplier gave a second image: never touched. */
  const supplierEdited = DEMO_PRODUCTS["supplier-a"]!.find(
    (p) => demoProductStatus(p) !== "archived",
  )!.sku;
  let jpeg: Buffer;
  let result: Awaited<ReturnType<typeof runSeed>>;
  let dummyOfSs2003: string;
  const imagesOf = async (sku: string) =>
    (await demoImages()).filter((i) => i.sku === sku);

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "horeca-seed-real-images-"));
    imagesDir = path.join(dir, "images");
    scrapedDir = path.join(dir, "scraped");
    await mkdir(imagesDir);
    await mkdir(path.join(scrapedDir, "images"), { recursive: true });
    jpeg = await sharp({
      create: { width: 40, height: 30, channels: 3, background: "#808080" },
    })
      .jpeg()
      .toBuffer();
    // SS-2003's dummy is already `ready` (the image-job test above); the SKU file replaces it.
    await writeFile(path.join(imagesDir, "SS-2003.jpg"), jpeg);
    await writeFile(path.join(imagesDir, `${supplierEdited}.jpg`), jpeg);
    // Fictional scraped data: two blenders, only the first with its image.
    const scraped = (sourceId: string, name: string) => ({
      source: "tehnomax",
      sourceId,
      name,
      brand: "Primjer",
      grossPriceCents: 12100,
      currency: "EUR",
      categoryHint: "bar.blenders",
    });
    await writeFile(
      path.join(scrapedDir, "tehnomax.json"),
      JSON.stringify({
        source: "tehnomax",
        products: [
          scraped("900001", "Blender Primjer 1,5l"),
          scraped("900002", "Blender Primjer 2l"),
        ],
      }),
    );
    await writeFile(
      path.join(scrapedDir, "images", "tehnomax-900001.jpg"),
      jpeg,
    );

    dummyOfSs2003 = (await imagesOf("SS-2003"))[0]!.id;
    // A supplier's own second image next to the dummy (as an upload would leave it).
    const [product] = await owner
      .select({ id: schema.products.id, org: schema.products.supplierOrgId })
      .from(schema.products)
      .where(eq(schema.products.sku, supplierEdited));
    await owner.insert(schema.productImages).values({
      productId: product!.id,
      supplierOrgId: product!.org,
      position: 1,
      originalKey: "products/supplier-upload/original",
      contentType: "image/webp",
      sizeBytes: 999,
      status: "pending",
    });

    result = await runSeed({
      appEnv: "local",
      password: PASSWORD,
      imagesDir,
      scrapedDir,
    });
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("replaces the seed's dummy with the file, in the bucket, and queues the dummy's purge", async () => {
    expect(result.dummyImagesReplaced).toBe(1);
    const images = await imagesOf("SS-2003");
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({
      contentType: "image/jpeg",
      status: "pending",
    });
    expect(images[0]!.id).not.toBe(dummyOfSs2003);
    expect(await storage.head(images[0]!.originalKey)).not.toBeNull();
    const purge = await owner.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job where name = 'image.purge' and data->>'imageId' = ${dummyOfSs2003}`,
    );
    expect(purge.rows[0]!.n).toBe(1);
  });

  it("never touches a product that has a supplier's image next to the dummy", async () => {
    expect(
      (await imagesOf(supplierEdited)).map((i) => i.contentType).sort(),
    ).toEqual(["image/png", "image/webp"]);
  });

  it("seeds a scraped product only with its image, and attaches it", async () => {
    expect(result.productsCreated).toBe(1);
    expect(result.imagesAttached).toBe(1);
    expect(await imagesOf("GO-T900001")).toEqual([
      expect.objectContaining({ contentType: "image/jpeg" }),
    ]);
    expect(await demoProductsOf("supplier-a")).not.toHaveProperty("GO-T900002");
  });

  it("changes nothing on a second run", async () => {
    const before = await demoImages();
    const again = await runSeed({
      appEnv: "local",
      password: PASSWORD,
      imagesDir,
      scrapedDir,
    });
    expect(again).toMatchObject({
      productsCreated: 0,
      imagesAttached: 0,
      dummyImagesReplaced: 0,
    });
    expect((await demoImages()).map((i) => i.id).sort()).toEqual(
      before.map((i) => i.id).sort(),
    );
  });

  it("refuses to seed the shops' photos on production, before changing anything", async () => {
    const before = await demoImages();
    await expect(
      runSeed({
        appEnv: "production",
        password: "Prod-seed-test-pw-1!",
        scrapedDir,
      }),
    ).rejects.toThrow(/not used on production/);
    await expect(
      runSeed({
        appEnv: "production",
        password: "Prod-seed-test-pw-1!",
        imagesDir,
      }),
    ).rejects.toThrow(/SEED_IMAGES_DIR is set/);
    expect(await demoImages()).toHaveLength(before.length);
  });
});

describe("closed registration", () => {
  it("still lets the seed create a user, while the HTTP sign-up stays refused", async () => {
    vi.stubEnv("REGISTRATION_OPEN", "false");
    try {
      const email = `seed-${randomBytes(4).toString("hex")}@example.test`;
      const created = await ensureDemoUser(
        owner,
        { email, name: "Closed Registration" },
        PASSWORD,
      );
      expect(created.created).toBe(true);

      const res = await getAuth().handler(
        new Request(`${ORIGIN}/api/auth/sign-up/email`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN },
          body: JSON.stringify({
            name: "Nope",
            email: `nope-${email}`,
            password: PASSWORD,
          }),
        }),
      );
      expect(res.status).toBe(403);

      await owner.delete(user).where(eq(user.email, email));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("production", () => {
  it.each([
    ["no password", undefined, /not set/],
    ["the README password", "Demo-1234!", /README/],
  ])(
    "refuses to seed with %s — and creates nothing",
    async (_name, password, message) => {
      const before = await owner.execute(sql`select count(*) as n from "user"`);
      await expect(runSeed({ appEnv: "production", password })).rejects.toThrow(
        message,
      );
      const after = await owner.execute(sql`select count(*) as n from "user"`);
      expect(after.rows).toEqual(before.rows);
    },
  );
});
