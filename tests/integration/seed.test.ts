/**
 * The seed against a real, migrated database (D3-B1): what it creates, that every demo user can really
 * sign in with the seed password, that the demo products exist (D8-A3) and the demo contract is active
 * (D8-A1), that the demo products get their dummy images in the bucket with a queued resize job (D10-A4), the demo
 * orders in their states (D12-B3), that a second run changes nothing,
 * that it works with registration closed, and that production refuses a missing password before touching
 * anything.
 */
import { randomBytes } from "node:crypto";
import { count, eq, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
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
  it("creates 7 users and 8 organizations", () => {
    expect(first.usersCreated).toBe(demoUsers().length);
    expect(first.usersCreated).toBe(7);
    expect(first.organizationsCreated).toBe(DEMO_ORGS.length);
    expect(first.organizationsCreated).toBe(8);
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

  it("makes one platform organization, five buyers/suppliers as listed, all approved", async () => {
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
        { type: "supplier", status: "approved", n: 4 }, // A, B, C + the multi-user's supplier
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
    expect(suppliers).toHaveLength(4);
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
    expect(demoProductTotal).toBe(70);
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
