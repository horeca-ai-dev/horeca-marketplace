/**
 * The checkout's pure parts and its checks before any query. With a database and the real mock stock API:
 * tests/integration/checkout.test.ts.
 */
import { describe, expect, it } from "vitest";
import type {
  AvailableCartLine,
  CartSupplierGroup,
  CartView,
} from "@/lib/schemas/cart";
import { NotFound, Validation } from "@/server/domain/errors";
import { ACTORS } from "@/server/domain/testing/authz-harness";
import {
  buildCheckoutView,
  getCheckout,
  placeOrder,
  type SupplierStock,
} from "./checkout";

const { buyerMember, supplierOwner, supplierMember, platform } = ACTORS;

const line = (
  sku: string,
  over: Partial<AvailableCartLine> = {},
): AvailableCartLine => ({
  available: true,
  productId: `id-${sku}`,
  sku,
  name: `Proizvod ${sku}`,
  brand: null,
  unit: "piece",
  quantity: 1,
  minOrderQty: 1,
  orderStep: 1,
  unitPriceCents: 1000,
  unitPriceCentsSeen: 1000,
  priceChanged: false,
  lineTotalCents: 1000,
  vatRateBps: 2100,
  stock: "in_stock",
  mainImage: null,
  ...over,
});

const group = (
  supplierOrgId: string,
  lines: AvailableCartLine[],
  over: Partial<CartSupplierGroup> = {},
): CartSupplierGroup => ({
  supplierOrgId,
  supplierName: `Firma ${supplierOrgId}`,
  agreement: { status: "none" },
  lines,
  subtotalCents: 0,
  ...over,
});

const cartOf = (...groups: CartSupplierGroup[]): CartView => ({
  groups,
  unavailableLines: [{ available: false, productId: "gone", quantity: 2 }],
  lineCount: 99,
  totalCents: 0,
});

const answered = (entries: [string, number][]): SupplierStock => ({
  answered: true,
  available: new Map(entries),
});

describe("buildCheckoutView", () => {
  it("VAT per line, rounded once per line (half-up); every total is a sum of the rounded lines", () => {
    // 3 × 333 = 999 net; 21 % = 209.79 → 210. 1 × 5 net; 7 % = 0.35 → 0. 1 × 50 net; 7 % = 3.5 → 4 (half-up).
    const view = buildCheckoutView(
      cartOf(
        group("s1", [
          line("A", { quantity: 3, unitPriceCents: 333 }),
          line("B", { unitPriceCents: 5, vatRateBps: 700 }),
        ]),
        group("s2", [line("C", { unitPriceCents: 50, vatRateBps: 700 })]),
      ),
      new Map([
        [
          "s1",
          answered([
            ["A", 10],
            ["B", 10],
          ]),
        ],
        ["s2", answered([["C", 10]])],
      ]),
    );
    const [s1, s2] = view.groups;
    expect(
      s1!.lines.map((l) => [l.netCents, l.vatCents, l.grossCents]),
    ).toEqual([
      [999, 210, 1209],
      [5, 0, 5],
    ]);
    expect([s1!.netCents, s1!.vatCents, s1!.grossCents]).toEqual([
      1004, 210, 1214,
    ]);
    expect([s2!.netCents, s2!.vatCents, s2!.grossCents]).toEqual([50, 4, 54]);
    expect([view.netCents, view.vatCents, view.grossCents]).toEqual([
      1054, 214, 1268,
    ]);
  });

  it("modes: direct and card under an active contract; card only when requested or none", () => {
    const view = buildCheckoutView(
      cartOf(
        group("s1", [line("A")], {
          agreement: {
            status: "active",
            agreementId: "a1",
            paymentTermDays: 30,
          },
        }),
        group("s2", [line("B")], {
          agreement: { status: "requested", agreementId: "a2" },
        }),
        group("s3", [line("C")]),
      ),
      new Map(),
    );
    expect(view.groups.map((g) => g.modes)).toEqual([
      ["direct", "platform"],
      ["platform"],
      ["platform"],
    ]);
    expect(view.groups[0]!.agreement).toEqual({
      status: "active",
      agreementId: "a1",
      paymentTermDays: 30,
    });
  });

  it("stock per line and per group: ok, short (insufficient wins), missing SKU, supplier down, never asked", () => {
    const view = buildCheckoutView(
      cartOf(
        group("ok", [line("A", { quantity: 5 })]),
        group("short", [line("B", { quantity: 6 }), line("C")]),
        group("missing", [line("D"), line("E")]),
        group("both", [line("F", { quantity: 9 }), line("G")]),
        group("down", [line("H")]),
        group("never", [line("I")]),
      ),
      new Map<string, SupplierStock>([
        ["ok", answered([["A", 5]])],
        [
          "short",
          answered([
            ["B", 5],
            ["C", 1],
          ]),
        ],
        ["missing", answered([["D", 1]])],
        ["both", answered([["F", 2]])],
        ["down", { answered: false }],
      ]),
    );
    const summary = view.groups.map((g) => [
      g.supplierOrgId,
      g.availability,
      g.lines.map((l) => l.stock),
    ]);
    expect(summary).toEqual([
      ["ok", "ok", ["ok"]],
      ["short", "out_of_stock", ["insufficient", "ok"]],
      ["missing", "unknown", ["ok", "unknown"]],
      ["both", "out_of_stock", ["insufficient", "unknown"]],
      ["down", "unknown", ["unknown"]],
      ["never", "unknown", ["unknown"]],
    ]);
  });

  it("keeps the cart's order and line data; unavailable lines and the cart's own totals are not used", () => {
    const view = buildCheckoutView(
      cartOf(
        group("s2", [
          line("B", { priceChanged: true, unitPriceCentsSeen: 900 }),
        ]),
        group("s1", [line("A")]),
      ),
      new Map(),
    );
    expect(view.groups.map((g) => g.supplierOrgId)).toEqual(["s2", "s1"]);
    expect(view.groups[0]!.lines[0]).toMatchObject({
      productId: "id-B",
      sku: "B",
      name: "Proizvod B",
      unit: "piece",
      quantity: 1,
      unitPriceCents: 1000,
      priceChanged: true,
      vatRateBps: 2100,
    });
    expect(JSON.stringify(view)).not.toContain("gone");
  });

  it("an empty cart is an empty view", () => {
    expect(buildCheckoutView(cartOf(), new Map())).toEqual({
      groups: [],
      netCents: 0,
      vatCents: 0,
      grossCents: 0,
    });
  });
});

describe("checkout: who may call, and input checks", () => {
  it("only buyers: a supplier or the platform gets NotFound before anything is read", async () => {
    for (const actor of [supplierOwner, supplierMember, platform]) {
      await expect(getCheckout(actor)).rejects.toBeInstanceOf(NotFound);
      await expect(placeOrder(actor, {} as never)).rejects.toBeInstanceOf(
        NotFound,
      );
    }
  });

  it("placeOrder validates its input first (still a stub until D9-B1c)", async () => {
    await expect(
      placeOrder(buyerMember, {
        idempotencyKey: "11111111-1111-4111-8111-111111111111",
        deliveryLocationId: "22222222-2222-4222-8222-222222222222",
        groups: [],
      }),
    ).rejects.toBeInstanceOf(Validation);
  });
});
