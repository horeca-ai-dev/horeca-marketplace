/**
 * Seeds the demo orders (D12-B3, decided by Marko 04.12.2026): ten orders in several states and in both purchase
 * modes, so the supplier and admin screens are not empty after a seed.
 *
 * THROUGH the real code, as the real actors — never an insert into the order tables:
 *   - the buyer's owner places each order with `createOrder` (prices, VAT, commission, ledger, pro-forma, the order
 *     e-mails, the PDF and the direct sub-orders' submission — exactly what a checkout writes; only the cart and the
 *     stock call are skipped, they are the checkout's own steps);
 *   - "paid by card": the buyer starts the attempt as `payOrder` does (`created`, then `pending` with a provider
 *     reference), then the seed books the receipt the way the worker does on `payment.succeeded` (`bookReceipt`,
 *     worker login) and submits the paid platform parts. The gateway is not called — a seed on a server has nobody to
 *     enter a card. Its provider reference (`pay_seed_…`) is unknown to the gateway, so NO paid order is seeded
 *     cancelled: its refund would ask the gateway about it forever;
 *   - every status change with `transitionSubOrder`, as the supplier's (or the buyer's) owner — so the events, the
 *     reversals and the status e-mails are the real ones.
 * When the worker runs, about 30 demo e-mails land in Mailpit and the PDFs are rendered.
 *
 * Idempotent: each order has a fixed idempotency key per buyer; an order whose key exists is skipped whole. A run
 * that stopped half-way leaves that order as it got — the next run does not repair it.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { CheckoutLine, PurchaseMode } from "@/lib/schemas/checkout";
import type { Actor } from "@/server/domain/actor";
import { createOrder } from "@/server/domain/create-order";
import { lineAmounts } from "@/server/domain/money";
import { resolveUnitPrices } from "@/server/domain/pricing";
import { transitionSubOrder } from "@/server/domain/sub-order-transitions";
import { bookReceipt, submitPaidSubOrders } from "@/server/jobs/payment-event";
import type { Db } from "../client";
import {
  buyerLocations,
  orders,
  orgProfiles,
  payments,
  products,
} from "../schema";
import { withSystemTx, withTx, type Tx } from "../tx";
import { ownerActor } from "./agreements";

export type OrderSeedResult = {
  ordersCreated: number;
};

type Step =
  | "confirm"
  | "ship"
  | "deliver"
  | { cancel: { by: "buyer" | "supplier"; reason: string } };

type OrderSpec = {
  /** The order's idempotency key (per buyer); how a second run recognises it. */
  key: string;
  buyer: "buyer-hotel" | "buyer-cafe";
  groups: {
    supplier: "supplier-a" | "supplier-b" | "supplier-c" | "multi-supplier";
    mode: PurchaseMode;
    /** SKU and quantity (a multiple of the product's order step, at least its minimum). */
    lines: [string, number][];
    /** Applied in this order, after the payment. */
    steps: Step[];
  }[];
  /** The card part was paid. */
  paid?: true;
};

const cancelBySupplier = (reason: string): Step => ({
  cancel: { by: "supplier", reason },
});

/** Ten orders (decided 04.12.2026). Gastro Oprema (supplier-a) sells to the hotel direct under the seeded contract. */
export const DEMO_ORDERS: readonly OrderSpec[] = [
  {
    key: "seed-demo-order-01",
    buyer: "buyer-hotel",
    groups: [
      {
        supplier: "supplier-a",
        mode: "direct",
        lines: [["GO-1021", 2]],
        steps: [],
      },
    ],
  },
  {
    key: "seed-demo-order-02",
    buyer: "buyer-hotel",
    groups: [
      {
        supplier: "supplier-a",
        mode: "direct",
        lines: [["GO-1011", 1]],
        steps: ["confirm"],
      },
    ],
  },
  {
    key: "seed-demo-order-03",
    buyer: "buyer-hotel",
    groups: [
      {
        supplier: "supplier-a",
        mode: "direct",
        lines: [
          ["GO-1001", 1],
          ["GO-1021", 1],
        ],
        steps: ["confirm", "ship", "deliver"],
      },
    ],
  },
  {
    key: "seed-demo-order-04",
    buyer: "buyer-hotel",
    groups: [
      {
        supplier: "supplier-a",
        mode: "direct",
        lines: [["GO-1007", 1]],
        steps: [
          cancelBySupplier("Model trenutno nije dostupan kod proizvođača."),
        ],
      },
    ],
  },
  {
    key: "seed-demo-order-05",
    buyer: "buyer-hotel",
    groups: [
      {
        supplier: "supplier-b",
        mode: "platform",
        lines: [
          ["SS-2001", 24],
          ["SS-2003", 48],
        ],
        steps: [],
      },
    ],
  },
  {
    key: "seed-demo-order-06",
    buyer: "buyer-hotel",
    paid: true,
    groups: [
      {
        supplier: "supplier-b",
        mode: "platform",
        lines: [["SS-2001", 36]],
        steps: ["confirm", "ship"],
      },
      {
        supplier: "supplier-c",
        mode: "platform",
        lines: [
          ["HT-3001", 10],
          ["HT-3009", 50],
        ],
        steps: ["confirm"],
      },
    ],
  },
  {
    key: "seed-demo-order-07",
    buyer: "buyer-hotel",
    paid: true,
    groups: [
      {
        supplier: "supplier-a",
        mode: "direct",
        lines: [["GO-1011", 2]],
        steps: ["confirm", "ship", "deliver"],
      },
      {
        supplier: "supplier-c",
        mode: "platform",
        lines: [["HT-3004", 6]],
        steps: ["confirm", "ship", "deliver"],
      },
    ],
  },
  {
    key: "seed-demo-order-08",
    buyer: "buyer-cafe",
    paid: true,
    groups: [
      {
        supplier: "supplier-b",
        mode: "platform",
        lines: [["SS-2003", 96]],
        steps: ["confirm", "ship", "deliver"],
      },
    ],
  },
  {
    key: "seed-demo-order-09",
    buyer: "buyer-cafe",
    groups: [
      {
        supplier: "supplier-c",
        mode: "platform",
        lines: [["HT-3009", 20]],
        steps: [
          {
            cancel: {
              by: "buyer",
              reason: "Naručili smo kod drugog dobavljača.",
            },
          },
        ],
      },
    ],
  },
  {
    key: "seed-demo-order-10",
    buyer: "buyer-cafe",
    paid: true,
    groups: [
      {
        supplier: "multi-supplier",
        mode: "platform",
        lines: [
          ["MT-4001", 1],
          ["MT-4003", 4],
        ],
        steps: ["confirm"],
      },
    ],
  },
];

/** Creates every demo order whose key does not exist yet. `owner` is the seed's owner connection (lookups only). */
export async function seedOrders(owner: Db): Promise<OrderSeedResult> {
  const actors = new Map<string, Actor>();
  const actorOf = async (key: string, orgType: "buyer" | "supplier") => {
    let actor = actors.get(key);
    if (!actor) {
      actor = await ownerActor(owner, key, orgType);
      actors.set(key, actor);
    }
    return actor;
  };

  let ordersCreated = 0;
  for (const spec of DEMO_ORDERS) {
    const buyer = await actorOf(spec.buyer, "buyer");
    const [existing] = await withTx(buyer, (tx) =>
      tx
        .select({ id: orders.id })
        .from(orders)
        .where(
          and(
            eq(orders.buyerOrgId, buyer.orgId),
            eq(orders.idempotencyKey, spec.key),
          ),
        ),
    );
    if (existing) continue;

    const suppliers = await Promise.all(
      spec.groups.map((g) => actorOf(g.supplier, "supplier")),
    );
    const placed = await withTx(buyer, async (tx) => {
      const [location] = await tx
        .select({ id: buyerLocations.id })
        .from(buyerLocations)
        .where(eq(buyerLocations.organizationId, buyer.orgId))
        .limit(1);
      if (!location) throw new Error(`${spec.buyer} has no delivery location`);
      const groups = [];
      for (const [i, group] of spec.groups.entries()) {
        groups.push({
          supplierOrgId: suppliers[i]!.orgId,
          supplierName: await supplierName(tx, suppliers[i]!.orgId),
          mode: group.mode,
          lines: await linesOf(tx, buyer, suppliers[i]!.orgId, group.lines),
        });
      }
      return createOrder(tx, buyer, {
        source: "cart",
        idempotencyKey: spec.key,
        requestHash: spec.key,
        deliveryLocationId: location.id,
        groups,
      });
    });

    if (spec.paid) await payByCard(buyer, spec.key, placed);

    for (const [i, group] of spec.groups.entries()) {
      const sub = placed.subOrders.find(
        (s) => s.supplierOrgId === suppliers[i]!.orgId,
      )!;
      for (const step of group.steps) {
        const who =
          typeof step === "object" && step.cancel.by === "buyer"
            ? buyer
            : suppliers[i]!;
        await withTx(who, (tx) =>
          transitionSubOrder(
            tx,
            who,
            typeof step === "object"
              ? {
                  subOrderId: sub.id,
                  event: "cancel",
                  reason: step.cancel.reason,
                }
              : { subOrderId: sub.id, event: step },
          ),
        );
      }
    }
    ordersCreated += 1;
  }
  return { ordersCreated };
}

async function supplierName(tx: Tx, orgId: string): Promise<string> {
  const [row] = await tx
    .select({ name: orgProfiles.legalName })
    .from(orgProfiles)
    .where(eq(orgProfiles.organizationId, orgId));
  return row!.name;
}

/** The lines as the checkout builds them (buildCheckoutView): the product as the buyer sees it, VAT per line. */
async function linesOf(
  tx: Tx,
  buyer: Actor,
  supplierOrgId: string,
  wanted: [string, number][],
): Promise<CheckoutLine[]> {
  const rows = await tx
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      unit: products.unit,
      basePriceCents: products.basePriceCents,
      vatRateBps: products.vatRateBps,
    })
    .from(products)
    .where(
      and(
        eq(products.supplierOrgId, supplierOrgId),
        inArray(
          products.sku,
          wanted.map(([sku]) => sku),
        ),
      ),
    );
  const prices = await resolveUnitPrices(
    tx,
    buyer,
    wanted.map(([sku, quantity]) => {
      const product = rows.find((r) => r.sku === sku);
      if (!product) throw new Error(`demo product ${sku} is missing`);
      return {
        id: product.id,
        basePriceCents: product.basePriceCents,
        quantity,
      };
    }),
  );
  return wanted.map(([sku, quantity]) => {
    const product = rows.find((r) => r.sku === sku);
    if (!product) throw new Error(`demo product ${sku} is missing`);
    const { unitPriceCents, source: priceSource } = prices.get(product.id)!;
    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      unit: product.unit,
      quantity,
      unitPriceCents,
      priceSource,
      priceChanged: false,
      vatRateBps: product.vatRateBps,
      ...lineAmounts({
        unitPriceCents,
        quantity,
        vatRateBps: product.vatRateBps,
      }),
      stock: "unknown",
    };
  });
}

/**
 * The card part paid: the buyer's attempt (`created` → `pending`, as `payOrder` writes it), then the worker's booking
 * of a `payment.succeeded` — the receipt, `recompute_order`, the paid platform parts submitted with their e-mails.
 */
async function payByCard(
  buyer: Actor,
  key: string,
  placed: Awaited<ReturnType<typeof createOrder>>,
): Promise<void> {
  const providerRef = `pay_seed_${key.replace(/[^a-z0-9]/g, "")}`;
  const payment = await withTx(buyer, async (tx) => {
    const [row] = await tx
      .insert(payments)
      .values({
        orderId: placed.id,
        buyerOrgId: buyer.orgId,
        idempotencyKey: `${key}-payment`,
        // What createOrder says is due by card (Σ of the platform sub-orders), as payOrder would ask.
        amountCents: placed.platformGrossCents,
        status: "created",
      })
      .returning();
    await tx
      .update(payments)
      .set({ status: "pending", providerRef, updatedAt: sql`now()` })
      .where(eq(payments.id, row!.id));
    return row!;
  });
  await withSystemTx(async (tx) => {
    await bookReceipt(tx, payment, providerRef);
    await tx.execute(sql`select app.recompute_order(${placed.id})`);
    await submitPaidSubOrders(tx, placed.id);
  });
}
