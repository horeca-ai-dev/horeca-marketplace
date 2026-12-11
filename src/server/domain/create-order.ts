/**
 * createOrder — writes one order inside the caller's checkout transaction (D9-B1c; decision 11.8 steps 6–9 as changed
 * by decision 012 §4 and §5). The policy is `checkout.placeOrder`.
 *
 * It is told WHAT to order (the supplier groups, each with its mode and lines, already checked by the caller against
 * the cart, the prices and the stock) and writes, in this order:
 *   orders → per group: sub_orders, order_lines, the `pending` event, the ledger entries → the pro-forma for the
 *   PLATFORM part (only if there is one) → app.recompute_order() → the jobs (the buyer's confirmation e-mail, the PDF,
 *   and for every DIRECT sub-order the supplier's e-mail and the submission to its API — D9-B1d; a PLATFORM
 *   sub-order gets both only once paid, D11-B2).
 * It checks again what is a rule of ANY order, whatever its source (the cart, or an accepted RFQ quote — S5-B2): the delivery
 * location is the buyer's own and not archived, `direct` only under an active contract, the buyer does not buy from its
 * own company (same tax ID, decision 3). RLS checks the rest a second time (insert policies of every table, the
 * ledger amounts against the sub-order, `direct` needs an active contract).
 *
 * Money only through money.ts: VAT per line (already in the lines), totals as sums of rounded lines, commission once
 * per sub-order on the NET with the rate resolved and snapshotted now (rule 7).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type {
  CheckoutLine,
  PlacedOrder,
  PurchaseMode,
} from "@/lib/schemas/checkout";
import type {
  BuyerSnapshot,
  DeliverySnapshot,
  ProformaContent,
  ProformaVatRow,
} from "@/lib/schemas/proforma";
import { APP_TIME_ZONE } from "@/i18n/config";
import {
  buyerLocations,
  ledgerEntries,
  orderLines,
  orders,
  orgProfiles,
  proformaInvoices,
  settings,
  subOrderEvents,
  subOrders,
} from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { SUPPLIER_SUBMIT_RETRY } from "@/server/jobs/queues";
import type { Actor } from "./actor";
import { loadAgreementStates } from "./agreements";
import { Conflict, NotFound } from "./errors";
import { checkoutLedgerEntries, commissionCents, sumAmounts } from "./money";
import { assertCan } from "./policy";

/**
 * One line to order, with its amounts already computed (money.ts, per line). A checkout line is one; an RFQ line
 * (S5-B2, ADR 019) has no catalogue product (`productId` null) and `priceSource` `rfq`.
 */
export type OrderLine = Pick<
  CheckoutLine,
  | "sku"
  | "name"
  | "unit"
  | "quantity"
  | "unitPriceCents"
  | "vatRateBps"
  | "netCents"
  | "vatCents"
  | "grossCents"
> &
  (
    | { productId: string; priceSource: CheckoutLine["priceSource"] }
    | { productId: null; priceSource: "rfq" }
  );

/** One supplier group to order. */
export type OrderGroup = {
  supplierOrgId: string;
  supplierName: string;
  mode: PurchaseMode;
  lines: OrderLine[];
};

/** Where the order comes from: the cart, or the RFQ quote the buyer has just accepted (RLS checks it is `accepted`). */
type OrderSource = { source: "cart" } | { source: "rfq"; rfqQuoteId: string };

export type NewOrder = OrderSource & {
  idempotencyKey: string;
  /** Hash of the checkout input: the same key with a different input is refused (decision 11.8 step 2). */
  requestHash: string;
  deliveryLocationId: string;
  /** In the order the sub-orders are numbered (-1, -2 …). */
  groups: OrderGroup[];
};

const LINE_LEDGER_TEXT = { sale: "Prodaja", commission: "Provizija" } as const;

/** `PF-2026-000123` → `2026000123`. The Montenegrin "poziv na broj" format is NOT known — verify. */
export function paymentReferenceOf(invoiceNumber: string): string {
  return invoiceNumber.replace(/\D/g, "");
}

/** Per VAT rate, sums of the rounded lines (never re-rounded), lowest rate first. */
export function vatBreakdownOf(lines: readonly OrderLine[]): ProformaVatRow[] {
  const rows = new Map<number, OrderLine[]>();
  for (const line of lines) {
    rows.set(line.vatRateBps, [...(rows.get(line.vatRateBps) ?? []), line]);
  }
  return [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, ofRate]) => {
      const sum = sumAmounts(ofRate);
      return {
        rate_bps: rate,
        net_cents: sum.netCents,
        vat_cents: sum.vatCents,
      };
    });
}

async function deliverySnapshotOf(
  tx: Tx,
  actor: Actor,
  locationId: string,
): Promise<DeliverySnapshot> {
  const [location] = await tx
    .select()
    .from(buyerLocations)
    .where(
      and(
        eq(buyerLocations.id, locationId),
        eq(buyerLocations.organizationId, actor.orgId),
      ),
    );
  if (!location) throw new NotFound();
  if (location.archivedAt) {
    throw new Conflict(
      "This delivery location is archived. Choose another one.",
      { reason: "DELIVERY_LOCATION_ARCHIVED" },
    );
  }
  return {
    label: location.label,
    address_line: location.addressLine,
    city: location.city,
    postal_code: location.postalCode,
    country: location.country,
    contact_name: location.contactName,
    contact_phone: location.contactPhone,
  };
}

async function buyerSnapshotOf(tx: Tx, actor: Actor): Promise<BuyerSnapshot> {
  const [buyer] = await tx
    .select()
    .from(orgProfiles)
    .where(eq(orgProfiles.organizationId, actor.orgId));
  if (!buyer) throw new NotFound();
  return {
    legal_name: buyer.legalName,
    tax_id: buyer.taxId,
    vat_number: buyer.vatNumber,
    address_line: buyer.addressLine,
    city: buyer.city,
    postal_code: buyer.postalCode,
    country: buyer.country,
  };
}

/** Rules of every order, checked inside the transaction: own company, contracts for `direct`. */
async function assertGroupsAllowed(
  tx: Tx,
  actor: Actor,
  buyer: BuyerSnapshot,
  groups: readonly OrderGroup[],
): Promise<void> {
  const supplierIds = groups.map((g) => g.supplierOrgId);
  const suppliers = await tx
    .select({ id: orgProfiles.organizationId, taxId: orgProfiles.taxId })
    .from(orgProfiles)
    .where(inArray(orgProfiles.organizationId, supplierIds));
  if (suppliers.some((s) => s.taxId === buyer.tax_id)) {
    throw new Conflict("You cannot order from your own company.", {
      reason: "SAME_COMPANY",
    });
  }
  const direct = groups.filter((g) => g.mode === "direct");
  if (direct.length === 0) return;
  const states = await loadAgreementStates(
    tx,
    actor.orgId,
    direct.map((g) => g.supplierOrgId),
  );
  if (direct.some((g) => states.get(g.supplierOrgId)?.status !== "active")) {
    throw new Conflict(
      "Ordering directly needs an active contract with the supplier.",
      { reason: "AGREEMENT_STATE_INVALID" },
    );
  }
}

/** Writes the order; answers it as the buyer sees it. Throws on a broken rule (nothing is kept: the caller rolls back). */
export async function createOrder(
  tx: Tx,
  actor: Actor,
  order: NewOrder,
): Promise<PlacedOrder> {
  assertCan(actor, "checkout.placeOrder");
  if (order.groups.length === 0) throw new Error("createOrder: no groups");

  const delivery = await deliverySnapshotOf(
    tx,
    actor,
    order.deliveryLocationId,
  );
  const buyer = await buyerSnapshotOf(tx, actor);
  await assertGroupsAllowed(tx, actor, buyer, order.groups);

  const groups = order.groups.map((group) => ({
    ...group,
    amounts: sumAmounts(group.lines),
  }));
  const total = sumAmounts(groups.map((g) => g.amounts));

  const numbered = await tx.execute<{ number: string }>(
    sql`select 'ORD-' || extract(year from now() at time zone ${APP_TIME_ZONE})::int || '-' ||
               lpad(nextval('order_number_seq')::text, 6, '0') as number`,
  );
  const orderNumber = numbered.rows[0]!.number;

  const [orderRow] = await tx
    .insert(orders)
    .values({
      number: orderNumber,
      buyerOrgId: actor.orgId,
      placedByUserId: actor.userId,
      idempotencyKey: order.idempotencyKey,
      requestHash: order.requestHash,
      source: order.source,
      rfqQuoteId: order.source === "rfq" ? order.rfqQuoteId : null,
      buyerSnapshot: buyer,
      deliverySnapshot: delivery,
      ...total,
    })
    .returning({ id: orders.id });
  const orderId = orderRow!.id;

  const placed: PlacedOrder = {
    id: orderId,
    number: orderNumber,
    subOrders: [],
    ...total,
    platformGrossCents: 0,
    directGrossCents: 0,
    paymentRedirectUrl: null,
  };
  const content: ProformaContent = { order_number: orderNumber, sections: [] };
  const platformLines: OrderLine[] = [];

  for (const [index, group] of groups.entries()) {
    const number = `${orderNumber}-${index + 1}`;
    const rate = await tx.execute<{ bps: number }>(
      sql`select app.resolve_commission_bps(${group.supplierOrgId}) as bps`,
    );
    const commissionBps = Number(rate.rows[0]!.bps);
    const commission = commissionCents(group.amounts.netCents, commissionBps);

    const [subOrder] = await tx
      .insert(subOrders)
      .values({
        orderId,
        number,
        buyerOrgId: actor.orgId,
        supplierOrgId: group.supplierOrgId,
        mode: group.mode,
        buyerSnapshot: buyer,
        deliverySnapshot: delivery,
        ...group.amounts,
        commissionBps,
        commissionCents: commission,
      })
      .returning({ id: subOrders.id });
    const subOrderId = subOrder!.id;

    await tx.insert(orderLines).values(
      group.lines.map((line, position) => ({
        subOrderId,
        buyerOrgId: actor.orgId,
        supplierOrgId: group.supplierOrgId,
        productId: line.productId,
        position: position + 1,
        sku: line.sku,
        name: line.name,
        unit: line.unit,
        unitPriceCents: line.unitPriceCents,
        // S1 snapshot (ADR 017): base, a volume tier or the buyer's own price.
        priceSource: line.priceSource,
        quantity: line.quantity,
        vatRateBps: line.vatRateBps,
        lineNetCents: line.netCents,
        lineVatCents: line.vatCents,
        lineGrossCents: line.grossCents,
      })),
    );
    await tx.insert(subOrderEvents).values({
      subOrderId,
      buyerOrgId: actor.orgId,
      supplierOrgId: group.supplierOrgId,
      fromStatus: null,
      toStatus: "pending",
      actorUserId: actor.userId,
      actorOrgId: actor.orgId,
    });
    // No RETURNING: a buyer cannot read the ledger (ledger_read), only write its checkout entries.
    await tx.insert(ledgerEntries).values(
      checkoutLedgerEntries({
        mode: group.mode,
        grossCents: group.amounts.grossCents,
        commissionCents: commission,
      }).map((entry) => ({
        supplierOrgId: group.supplierOrgId,
        subOrderId,
        type: entry.type,
        amountCents: entry.amountCents,
        description: `${LINE_LEDGER_TEXT[entry.type as "sale" | "commission"]} ${number}`,
        reference: number,
        createdByUserId: actor.userId,
      })),
    );
    // Direct: the supplier is told and the sub-order is sent to its API right after the commit (decision 012 §7).
    // Platform: both only once the card payment is confirmed (D11-B2) — an unpaid card part may still expire.
    if (group.mode === "direct") {
      await enqueue(tx, "email.send", {
        template: "supplier-new-sub-order",
        id: subOrderId,
      });
      await enqueue(
        tx,
        "supplier.submit",
        { subOrderId },
        SUPPLIER_SUBMIT_RETRY,
      );
    }

    placed.subOrders.push({
      id: subOrderId,
      number,
      supplierOrgId: group.supplierOrgId,
      supplierName: group.supplierName,
      mode: group.mode,
      grossCents: group.amounts.grossCents,
    });
    if (group.mode === "platform") {
      placed.platformGrossCents += group.amounts.grossCents;
      platformLines.push(...group.lines);
      content.sections.push({
        sub_order_number: number,
        supplier_org_id: group.supplierOrgId,
        supplier_name: group.supplierName,
        lines: group.lines.map((line) => ({
          sku: line.sku,
          name: line.name,
          unit: line.unit,
          quantity: line.quantity,
          unit_price_cents: line.unitPriceCents,
          vat_rate_bps: line.vatRateBps,
          net_cents: line.netCents,
          vat_cents: line.vatCents,
          gross_cents: line.grossCents,
        })),
        net_cents: group.amounts.netCents,
        vat_cents: group.amounts.vatCents,
        gross_cents: group.amounts.grossCents,
      });
    } else {
      placed.directGrossCents += group.amounts.grossCents;
    }
  }

  // The pro-forma: the platform part only (decision 012 §5); an order paid entirely outside the platform gets none.
  if (content.sections.length > 0) {
    const issued = await tx.execute<{ number: string }>(
      sql`select app.next_invoice_number() as number`,
    );
    const invoiceNumber = issued.rows[0]!.number;
    const config = new Map(
      (
        await tx
          .select({ key: settings.key, value: settings.value })
          .from(settings)
          .where(
            inArray(settings.key, ["platform_company", "invoice_due_days"]),
          )
      ).map((row) => [row.key, row.value]),
    );
    const issuer = config.get("platform_company");
    const dueDays = Number(config.get("invoice_due_days"));
    if (!issuer || !Number.isInteger(dueDays)) {
      throw new Error("settings platform_company / invoice_due_days missing");
    }
    const platformTotal = sumAmounts(platformLines);
    const [invoice] = await tx
      .insert(proformaInvoices)
      .values({
        orderId,
        buyerOrgId: actor.orgId,
        number: invoiceNumber,
        issuerSnapshot: issuer,
        buyerSnapshot: buyer,
        contentSnapshot: content,
        vatBreakdown: vatBreakdownOf(platformLines),
        ...platformTotal,
        dueDate: sql`(now() at time zone ${APP_TIME_ZONE})::date + ${dueDays}::int`,
        paymentReference: paymentReferenceOf(invoiceNumber),
      })
      .returning({ id: proformaInvoices.id });
    await enqueue(tx, "invoice.render", { invoiceId: invoice!.id });
  }

  // Order status and payment status are derived (a direct-only order: not_applicable).
  await tx.execute(sql`select app.recompute_order(${orderId})`);
  await enqueue(tx, "email.send", {
    template: "order-confirmation",
    id: orderId,
  });
  return placed;
}
