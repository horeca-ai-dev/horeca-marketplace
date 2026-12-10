/**
 * Cart services (D8-B1) against a real, migrated Postgres with RLS on: every call goes through withTx(actor).
 *
 *   Alfa (approved):   p1 1 000 ¢, min 6 step 3, low stock · p2 2 500 ¢, an image · p4 a draft
 *   Beta (approved):   p3 700 ¢ — buyer A has an ACTIVE contract with Beta (30 days), a REQUESTED one with nobody
 *   Sigma (suspended): p5 — invisible to buyers
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { CartView } from "@/lib/schemas/cart";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { getAgreementWith } from "@/server/domain/agreements";
import {
  addCartItem,
  getCart,
  getCartCount,
  removeCartItem,
  updateCartItem,
} from "@/server/domain/cart";
import { NotFound, Validation } from "@/server/domain/errors";
import {
  ACTORS,
  expectedOutcome,
  outcomeOf,
  parseAllowed,
  parseMatrixRows,
} from "@/server/domain/testing/authz-harness";
import { failsWith } from "./helpers";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  products,
  productImages,
  productStock,
  categories,
  orgProfiles,
  carts,
  cartItems,
  supplierAgreements,
} = schema;

const run = randomBytes(4).toString("hex");
const buyerA = `t_cA_${run}`;
const buyerB = `t_cB_${run}`;
const alfa = `t_cAlfa_${run}`;
const beta = `t_cBeta_${run}`;
const sigma = `t_cSigma_${run}`;
const orgIds = [buyerA, buyerB, alfa, beta, sigma];

const user = (org: string, role: string) => `u_${org}_${role}`;
const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: user(orgId, role), orgId, orgType, role });
const aOwner = actor(buyerA, "buyer");
const aMember = actor(buyerA, "buyer", "member");
const bOwner = actor(buyerB, "buyer");
const userIds = [
  aOwner.userId,
  aMember.userId,
  bOwner.userId,
  user(beta, "owner"),
];

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);
const p: Record<string, string> = {};

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

beforeAll(async () => {
  const now = new Date();
  await owner
    .insert(schema.user)
    .values(
      userIds.map((id) => ({ id, name: id, email: `${id}@example.test` })),
    );
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  const names: Record<string, string> = {
    [alfa]: "Alfa d.o.o.",
    [beta]: "Beta d.o.o.",
    [sigma]: "Sigma d.o.o.",
  };
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: id in names ? ("supplier" as const) : ("buyer" as const),
      status: id === sigma ? ("suspended" as const) : ("approved" as const),
      legalName: names[id] ?? `Kupac ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  const [category] = await owner
    .insert(categories)
    .values({ path: `tc_${run}`, slug: `tc-${run}`, name: "Kat", depth: 1 })
    .returning({ id: categories.id });

  const add = async (
    label: string,
    supplierOrgId: string,
    over: Partial<typeof products.$inferInsert> = {},
  ) => {
    const [row] = await owner
      .insert(products)
      .values({
        supplierOrgId,
        categoryId: category!.id,
        sku: `C-${run}-${label}`,
        name: `Proizvod ${label}`,
        basePriceCents: 1000,
        vatRateBps: 2100,
        status: "active",
        ...over,
      })
      .returning({ id: products.id });
    p[label] = row!.id;
  };
  await add("p1", alfa, { minOrderQty: 6, orderStep: 3, unit: "box" });
  await add("p2", alfa, { basePriceCents: 2500 });
  await add("p3", beta, { basePriceCents: 700 });
  await add("p4", alfa, { status: "draft" });
  await add("p5", sigma);

  await owner.insert(productStock).values({
    productId: p.p1!,
    status: "ok",
    availableQty: 4,
    fetchedAt: now,
  });
  const [image] = await owner
    .insert(productImages)
    .values({
      productId: p.p2!,
      supplierOrgId: alfa,
      position: 0,
      alt: "Slika",
      originalKey: `products/${randomUUID()}/original`,
      contentType: "image/jpeg",
      sizeBytes: 1000,
      status: "ready",
    })
    .returning({ id: productImages.id });
  p.image = image!.id;

  await owner.insert(supplierAgreements).values({
    buyerOrgId: buyerA,
    supplierOrgId: beta,
    status: "active",
    paymentTermDays: 30,
    requestedByUserId: aOwner.userId,
    decidedByUserId: user(beta, "owner"),
    decidedAt: now,
  });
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
  await owner
    .delete(productStock)
    .where(inArray(productStock.productId, Object.values(p)));
  await owner
    .delete(productImages)
    .where(inArray(productImages.supplierOrgId, orgIds));
  await owner.execute(
    sql`delete from products where supplier_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`tc_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(inArray(schema.user.id, userIds));
  await ownerPool.end();
  await closeDb();
});

describe("an empty cart", () => {
  it("a buyer without a cart sees an empty one, count 0, and no cart row is created by reading", async () => {
    expect(await as(bOwner, (tx) => getCart(tx, bOwner))).toEqual({
      groups: [],
      unavailableLines: [],
      lineCount: 0,
      totalCents: 0,
    });
    expect(await as(bOwner, (tx) => getCartCount(tx, bOwner))).toBe(0);
    expect(
      await owner.select().from(carts).where(eq(carts.buyerOrgId, buyerB)),
    ).toEqual([]);
  });
});

describe("adding, changing, removing", () => {
  it("adding creates the cart and a line with the price seen now; the whole cart comes back", async () => {
    const cart = await as(aOwner, (tx) =>
      addCartItem(tx, aOwner, { productId: p.p1!, quantity: 6 }),
    );
    expect(cart.lineCount).toBe(1);
    expect(cart.groups).toEqual([
      {
        supplierOrgId: alfa,
        supplierName: "Alfa d.o.o.",
        agreement: { status: "none" },
        lines: [
          {
            available: true,
            productId: p.p1,
            sku: `C-${run}-p1`,
            name: "Proizvod p1",
            brand: null,
            unit: "box",
            quantity: 6,
            minOrderQty: 6,
            orderStep: 3,
            unitPriceCents: 1000,
            priceSource: "base",
            basePriceCents: 1000,
            unitPriceCentsSeen: 1000,
            priceChanged: false,
            lineTotalCents: 6000,
            vatRateBps: 2100,
            stock: "low_stock",
            mainImage: null,
          },
        ],
        subtotalCents: 6000,
      },
    ]);
    expect(cart.totalCents).toBe(6000);
    const [line] = await owner
      .select()
      .from(cartItems)
      .where(eq(cartItems.productId, p.p1!));
    expect(line).toMatchObject({
      buyerOrgId: buyerA,
      addedByUserId: aOwner.userId,
    });
  });

  it("adding the same product again ADDS to the line", async () => {
    const cart = await as(aOwner, (tx) =>
      addCartItem(tx, aOwner, { productId: p.p1!, quantity: 3 }),
    );
    expect(cart.groups[0]!.lines[0]!.quantity).toBe(9);
    expect(cart.lineCount).toBe(1);
  });

  it("a total that breaks the minimum or the step is refused and nothing is saved", async () => {
    const error = await failure(
      as(aOwner, (tx) =>
        addCartItem(tx, aOwner, { productId: p.p1!, quantity: 4 }),
      ),
    );
    expect(error).toBeInstanceOf(Validation);
    expect((error as Validation).fieldErrors).toEqual({
      quantity: ["The quantity must be a multiple of 3."],
    });
    const cart = await as(aOwner, (tx) => getCart(tx, aOwner));
    expect(cart.groups[0]!.lines[0]!.quantity).toBe(9); // rolled back

    expect(
      await failure(
        as(bOwner, (tx) =>
          addCartItem(tx, bOwner, { productId: p.p1!, quantity: 3 }),
        ),
      ),
    ).toBeInstanceOf(Validation); // below the minimum of 6
  });

  it("only a product the buyer can see: a draft, a suspended supplier's, an unknown one → NotFound", async () => {
    for (const productId of [p.p4!, p.p5!, randomUUID()]) {
      expect(
        await failure(
          as(aOwner, (tx) =>
            addCartItem(tx, aOwner, { productId, quantity: 1 }),
          ),
        ),
      ).toBeInstanceOf(NotFound);
    }
  });

  it("updating SETS the quantity under the same rules; a product not in the cart is NotFound", async () => {
    let cart = await as(aOwner, (tx) =>
      updateCartItem(tx, aOwner, { productId: p.p1!, quantity: 12 }),
    );
    expect(cart.groups[0]!.lines[0]!.quantity).toBe(12);
    expect(
      await failure(
        as(aOwner, (tx) =>
          updateCartItem(tx, aOwner, { productId: p.p1!, quantity: 7 }),
        ),
      ),
    ).toBeInstanceOf(Validation);
    expect(
      await failure(
        as(aOwner, (tx) =>
          updateCartItem(tx, aOwner, { productId: p.p3!, quantity: 1 }),
        ),
      ),
    ).toBeInstanceOf(NotFound);
    cart = await as(aOwner, (tx) => getCart(tx, aOwner));
    expect(cart.groups[0]!.lines[0]!.quantity).toBe(12);
  });

  it("removing takes the line out; removing again is not an error", async () => {
    await as(aOwner, (tx) =>
      addCartItem(tx, aOwner, { productId: p.p2!, quantity: 1 }),
    );
    let cart = await as(aOwner, (tx) =>
      removeCartItem(tx, aOwner, { productId: p.p2! }),
    );
    expect(cart.groups[0]!.lines.map((l) => l.productId)).toEqual([p.p1]);
    cart = await as(aOwner, (tx) =>
      removeCartItem(tx, aOwner, { productId: p.p2! }),
    );
    expect(cart.lineCount).toBe(1);
  });
});

describe("the cart's view", () => {
  it("one cart per buyer ORGANIZATION: a member sees and changes the owner's cart; another buyer never sees it", async () => {
    await as(aMember, (tx) =>
      addCartItem(tx, aMember, { productId: p.p3!, quantity: 2 }),
    );
    const fromOwner = await as(aOwner, (tx) => getCart(tx, aOwner));
    const fromMember = await as(aMember, (tx) => getCart(tx, aMember));
    expect(fromMember).toEqual(fromOwner);
    expect(fromOwner.lineCount).toBe(2);
    expect(await as(aOwner, (tx) => getCartCount(tx, aOwner))).toBe(2);

    expect(await as(bOwner, (tx) => getCartCount(tx, bOwner))).toBe(0);
    expect((await as(bOwner, (tx) => getCart(tx, bOwner))).groups).toEqual([]);
    // Another buyer cannot change A's lines either: it has no such line in its own cart.
    expect(
      await failure(
        as(bOwner, (tx) =>
          updateCartItem(tx, bOwner, { productId: p.p3!, quantity: 1 }),
        ),
      ),
    ).toBeInstanceOf(NotFound);
  });

  it("groups by supplier, sorted by name, each with its contract state, subtotals and a net total", async () => {
    await as(aOwner, (tx) =>
      addCartItem(tx, aOwner, { productId: p.p2!, quantity: 1 }),
    );
    const cart = await as(aOwner, (tx) => getCart(tx, aOwner));
    expect(
      cart.groups.map((g) => [g.supplierName, g.agreement, g.subtotalCents]),
    ).toEqual([
      ["Alfa d.o.o.", { status: "none" }, 12 * 1000 + 2500],
      [
        "Beta d.o.o.",
        {
          status: "active",
          agreementId: expect.any(String),
          paymentTermDays: 30,
        },
        2 * 700,
      ],
    ]);
    expect(cart.totalCents).toBe(14_500 + 1_400);
    const p2Line = cart.groups[0]!.lines.find((l) => l.productId === p.p2);
    expect(p2Line?.mainImage).toEqual({ imageId: p.image, alt: "Slika" });
    expect(p2Line?.stock).toBe("unknown");
    expect(
      await as(aOwner, (tx) => getAgreementWith(tx, aOwner, beta)),
    ).toMatchObject({ status: "active", paymentTermDays: 30 });
    expect(
      await as(aOwner, (tx) => getAgreementWith(tx, aOwner, alfa)),
    ).toEqual({ status: "none" });
  });

  it("a price changed since the line was added is shown; updating the line confirms the new price", async () => {
    await owner
      .update(products)
      .set({ basePriceCents: 1100 })
      .where(eq(products.id, p.p1!));
    let line = (await as(aOwner, (tx) => getCart(tx, aOwner))).groups[0]!
      .lines[0]!;
    expect(line).toMatchObject({
      unitPriceCents: 1100,
      unitPriceCentsSeen: 1000,
      priceChanged: true,
      lineTotalCents: 12 * 1100,
    });
    line = (
      await as(aOwner, (tx) =>
        updateCartItem(tx, aOwner, { productId: p.p1!, quantity: 12 }),
      )
    ).groups[0]!.lines[0]!;
    expect(line).toMatchObject({
      unitPriceCentsSeen: 1100,
      priceChanged: false,
    });
  });

  it("a product that becomes invisible moves to unavailableLines: out of the totals, still counted, removable", async () => {
    await owner
      .update(products)
      .set({ status: "draft" })
      .where(eq(products.id, p.p3!));
    const cart = await as(aOwner, (tx) => getCart(tx, aOwner));
    expect(cart.groups.map((g) => g.supplierName)).toEqual(["Alfa d.o.o."]);
    expect(cart.unavailableLines).toEqual([
      { available: false, productId: p.p3, quantity: 2 },
    ]);
    expect(cart.lineCount).toBe(3);
    expect(cart.totalCents).toBe(12 * 1100 + 2500);
    expect(
      await failure(
        as(aOwner, (tx) =>
          updateCartItem(tx, aOwner, { productId: p.p3!, quantity: 4 }),
        ),
      ),
    ).toBeInstanceOf(NotFound);
    const after = await as(aOwner, (tx) =>
      removeCartItem(tx, aOwner, { productId: p.p3! }),
    );
    expect(after.unavailableLines).toEqual([]);
    expect(after.lineCount).toBe(2);
  });
});

// ───────────────────────── authorization (D8-B2) ─────────────────────────
// The cart belongs to the buyer ORGANIZATION: every member uses it, nobody else reaches it — not through the
// services, and not through a direct query either (RLS is the second layer).

const alfaOwner = actor(alfa, "supplier");
const alfaMember = actor(alfa, "supplier", "member");
const platformActor = actor(`t_cP_${run}`, "platform");

/** The five kinds of actor of the matrix, played by real fixtures (ACTORS gives the kinds, these the organizations). */
const AS_KIND: Record<keyof typeof ACTORS, Actor> = {
  buyerOwner: aOwner,
  buyerMember: aMember,
  supplierOwner: alfaOwner,
  supplierMember: alfaMember,
  platform: platformActor,
};

const quantityOf = (cart: CartView, productId: string) =>
  cart.groups.flatMap((g) => g.lines).find((l) => l.productId === productId)
    ?.quantity;
const cartIdOf = async (buyerOrgId: string) =>
  (await owner.select().from(carts).where(eq(carts.buyerOrgId, buyerOrgId)))[0]
    ?.id;

describe("authorization (D8-B2)", () => {
  beforeAll(async () => {
    await owner.execute(
      sql`delete from cart_items where buyer_org_id in (${buyerA}, ${buyerB})`,
    );
  });

  it("every cart action × every kind of actor answers what permission-matrix.md says", async () => {
    const document = readFileSync(
      new URL(
        "../../docs/decisions-9-11/permission-matrix.md",
        import.meta.url,
      ),
      "utf8",
    );
    const rows = parseMatrixRows(document);
    const ruleOf = (action: string) =>
      parseAllowed(rows.find((row) => row.actions.includes(action))!.allowed);

    // In this order, so each allowed call finds what it needs (the line to update, then to remove).
    const calls: [string, (tx: Tx, a: Actor) => Promise<unknown>][] = [
      [
        "cart.addItem",
        (tx, a) => addCartItem(tx, a, { productId: p.p2!, quantity: 1 }),
      ],
      ["cart.view", (tx, a) => getCart(tx, a)],
      ["cart.view", (tx, a) => getCartCount(tx, a)],
      [
        "cart.updateItem",
        (tx, a) => updateCartItem(tx, a, { productId: p.p2!, quantity: 2 }),
      ],
      [
        "cart.removeItem",
        (tx, a) => removeCartItem(tx, a, { productId: p.p2! }),
      ],
    ];
    const seen: string[] = [];
    for (const kind of Object.keys(AS_KIND) as (keyof typeof ACTORS)[]) {
      for (const [action, call] of calls) {
        const expected = expectedOutcome(ruleOf(action), ACTORS[kind], "own");
        const who = AS_KIND[kind];
        const got = await outcomeOf(() => as(who, (tx) => call(tx, who)));
        seen.push(`${kind} ${action} ${got}`);
        expect(got, `${kind} ${action}`).toBe(
          expected === "allow" ? "allowed" : expected,
        );
      }
    }
    // The document really says "buyers only": both buyer kinds were allowed, the other three were not.
    expect(seen.filter((s) => s.endsWith("allowed"))).toHaveLength(10);
    expect(seen.filter((s) => s.endsWith("not_found"))).toHaveLength(15);
  });

  it("buyer B never reaches buyer A's lines: same product → its own line; update → NotFound; remove → no-op", async () => {
    await as(aOwner, (tx) =>
      addCartItem(tx, aOwner, { productId: p.p1!, quantity: 6 }),
    );
    await as(aOwner, (tx) =>
      addCartItem(tx, aOwner, { productId: p.p2!, quantity: 2 }),
    );

    const bCart = await as(bOwner, (tx) =>
      addCartItem(tx, bOwner, { productId: p.p1!, quantity: 9 }),
    );
    expect(quantityOf(bCart, p.p1!)).toBe(9);
    expect(bCart.lineCount).toBe(1);
    expect(
      await failure(
        as(bOwner, (tx) =>
          updateCartItem(tx, bOwner, { productId: p.p2!, quantity: 5 }),
        ),
      ),
    ).toBeInstanceOf(NotFound);
    const afterRemove = await as(bOwner, (tx) =>
      removeCartItem(tx, bOwner, { productId: p.p2! }),
    );
    expect(afterRemove.lineCount).toBe(1);
    await as(bOwner, (tx) =>
      updateCartItem(tx, bOwner, { productId: p.p1!, quantity: 12 }),
    );

    const aCart = await as(aOwner, (tx) => getCart(tx, aOwner));
    expect(quantityOf(aCart, p.p1!)).toBe(6);
    expect(quantityOf(aCart, p.p2!)).toBe(2);
    expect(aCart.lineCount).toBe(2);
    expect(await as(bOwner, (tx) => getCartCount(tx, bOwner))).toBe(1);
  });

  it("member and owner share the cart: a member changes and removes a line the owner added", async () => {
    await as(aMember, (tx) =>
      updateCartItem(tx, aMember, { productId: p.p2!, quantity: 5 }),
    );
    expect(
      quantityOf(await as(aOwner, (tx) => getCart(tx, aOwner)), p.p2!),
    ).toBe(5);
    await as(aMember, (tx) =>
      removeCartItem(tx, aMember, { productId: p.p2! }),
    );
    const cart = await as(aOwner, (tx) => getCart(tx, aOwner));
    expect(quantityOf(cart, p.p2!)).toBeUndefined();
    expect(cart.lineCount).toBe(1);
  });

  it("RLS without the services: buyer B reads, changes and deletes nothing of A's cart, and cannot slip a line into it", async () => {
    const aCart = (await cartIdOf(buyerA))!;
    const bCart = (await cartIdOf(buyerB))!;
    const line = {
      productId: p.p2!,
      quantity: 1,
      unitPriceCentsSeen: 2500,
      addedByUserId: bOwner.userId,
    };
    await as(bOwner, async (tx) => {
      expect(
        await tx.select().from(cartItems).where(eq(cartItems.cartId, aCart)),
      ).toEqual([]);
      expect((await tx.select().from(carts)).map((c) => c.buyerOrgId)).toEqual([
        buyerB,
      ]);
      expect(
        await tx
          .update(cartItems)
          .set({ quantity: 999 })
          .where(eq(cartItems.cartId, aCart))
          .returning(),
      ).toEqual([]);
      expect(
        await tx
          .delete(cartItems)
          .where(eq(cartItems.cartId, aCart))
          .returning(),
      ).toEqual([]);
    });
    // Each refused write in its own transaction (a refused statement ends the transaction).
    await failsWith("42501", () =>
      as(bOwner, (tx) =>
        tx
          .insert(cartItems)
          .values({ ...line, cartId: aCart, buyerOrgId: buyerA }),
      ),
    );
    await failsWith("42501", () =>
      as(bOwner, (tx) =>
        // B's own buyer_org_id, but A's cart: the policy checks the cart's owner too.
        tx
          .insert(cartItems)
          .values({ ...line, cartId: aCart, buyerOrgId: buyerB }),
      ),
    );
    await failsWith("42501", () =>
      as(bOwner, (tx) =>
        tx
          .update(cartItems)
          .set({ cartId: aCart })
          .where(eq(cartItems.cartId, bCart)),
      ),
    );
    expect(
      quantityOf(await as(aOwner, (tx) => getCart(tx, aOwner)), p.p1!),
    ).toBe(6);
    expect(await as(aOwner, (tx) => getCartCount(tx, aOwner))).toBe(1);
  });

  it("RLS without the services: a supplier reads no cart, not even one holding its own products; nor does the platform", async () => {
    for (const who of [alfaOwner, alfaMember, platformActor]) {
      await as(who, async (tx) => {
        expect(await tx.select().from(carts)).toEqual([]);
        expect(await tx.select().from(cartItems)).toEqual([]);
      });
    }
  });

  it("a user in two buyer organizations uses the cart of the one they act for", async () => {
    // A's owner, acting for B (as after an organization switch; resolveActor checks the membership).
    const switched: Actor = { ...aOwner, orgId: buyerB, role: "member" };
    const cart = await as(switched, (tx) => getCart(tx, switched));
    expect(quantityOf(cart, p.p1!)).toBe(12); // B's line, not A's 6
    await as(switched, (tx) =>
      addCartItem(tx, switched, { productId: p.p2!, quantity: 1 }),
    );
    expect(await as(bOwner, (tx) => getCartCount(tx, bOwner))).toBe(2);
    expect(await as(aOwner, (tx) => getCartCount(tx, aOwner))).toBe(1);
  });
});
