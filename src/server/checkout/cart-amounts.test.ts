/**
 * The cart page takes ONLY amounts from the checkout view built without stock answers (D8-A1). This pins
 * both halves: the amounts are right with an empty stock map, and nothing about stock or availability
 * leaks out of `cartAmounts`.
 */
import { describe, expect, it } from "vitest";
import type {
  AvailableCartLine,
  CartSupplierGroup,
  CartView,
} from "@/lib/schemas/cart";
import { cartAmounts } from "./cart-amounts";
import { buildCheckoutView } from "./checkout";

const line = (
  productId: string,
  unitPriceCents: number,
  quantity: number,
  vatRateBps: number,
  over: Partial<AvailableCartLine> = {},
): AvailableCartLine => ({
  available: true,
  productId,
  sku: `SKU-${productId}`,
  name: `Proizvod ${productId}`,
  brand: null,
  unit: "piece",
  quantity,
  minOrderQty: 1,
  orderStep: 1,
  unitPriceCents,
  priceSource: "base",
  basePriceCents: unitPriceCents,
  unitPriceCentsSeen: unitPriceCents,
  priceChanged: false,
  lineTotalCents: unitPriceCents * quantity,
  vatRateBps,
  stock: "in_stock",
  mainImage: null,
  ...over,
});

const group = (
  supplierOrgId: string,
  lines: AvailableCartLine[],
): CartSupplierGroup => ({
  supplierOrgId,
  supplierName: `Firma ${supplierOrgId}`,
  agreement: { status: "none" },
  lines,
  subtotalCents: lines.reduce((sum, l) => sum + l.lineTotalCents, 0),
});

// Supplier A: 3 × 3,33 € at 21 % and 2 × 10,05 € at 7 %; supplier B: 12 × 1,99 € at 15 % and 1 × 5,00 € at 0 %.
// VAT is rounded half-up once per line: 9,99 × 21 % = 2,0979 → 2,10 · 20,10 × 7 % = 1,407 → 1,41 ·
// 23,88 × 15 % = 3,582 → 3,58 · 0 % → 0.
const cart: CartView = {
  groups: [
    group("org-a", [line("p1", 333, 3, 2100), line("p2", 1005, 2, 700)]),
    group("org-b", [
      line("p3", 199, 12, 1500, {
        stock: "out_of_stock",
        priceChanged: true,
        unitPriceCentsSeen: 189,
      }),
      line("p4", 500, 1, 0, { stock: "unknown" }),
    ]),
  ],
  unavailableLines: [{ available: false, productId: "gone", quantity: 4 }],
  lineCount: 5,
  totalCents: 999 + 2010 + 2388 + 500,
};

describe("cartAmounts (the checkout view without stock answers)", () => {
  const amounts = cartAmounts(cart);

  it("gives net, VAT and gross per line, VAT rounded once per line", () => {
    expect(amounts.lines).toEqual({
      p1: { netCents: 999, vatCents: 210, grossCents: 1209 },
      p2: { netCents: 2010, vatCents: 141, grossCents: 2151 },
      p3: { netCents: 2388, vatCents: 358, grossCents: 2746 },
      p4: { netCents: 500, vatCents: 0, grossCents: 500 },
    });
  });

  it("gives each supplier group the sum of its rounded lines", () => {
    expect(amounts.groups).toEqual({
      "org-a": { netCents: 3009, vatCents: 351, grossCents: 3360 },
      "org-b": { netCents: 2888, vatCents: 358, grossCents: 3246 },
    });
  });

  it("gives the cart the sum of its groups; net equals the cart's own totals", () => {
    expect(amounts.total).toEqual({
      netCents: 5897,
      vatCents: 709,
      grossCents: 6606,
    });
    expect(amounts.total.netCents).toBe(cart.totalCents);
    for (const g of cart.groups) {
      expect(amounts.groups[g.supplierOrgId]!.netCents).toBe(g.subtotalCents);
    }
  });

  it("leaves the unavailable lines out of every amount", () => {
    expect(Object.keys(amounts.lines)).not.toContain("gone");
  });

  it("returns amounts only — no stock, availability, mode or price-change field", () => {
    const allowed = ["grossCents", "netCents", "vatCents"];
    for (const entry of [
      amounts.total,
      ...Object.values(amounts.lines),
      ...Object.values(amounts.groups),
    ]) {
      expect(Object.keys(entry).sort()).toEqual(allowed);
    }
    expect(Object.keys(amounts).sort()).toEqual(["groups", "lines", "total"]);
  });

  it("does not depend on the cart's stock badges or price-change marks", () => {
    const plain: CartView = {
      ...cart,
      groups: cart.groups.map((g) => ({
        ...g,
        lines: g.lines.map((l) => ({
          ...l,
          stock: "in_stock" as const,
          priceChanged: false,
        })),
      })),
    };
    expect(cartAmounts(plain)).toEqual(amounts);
  });
});

describe("buildCheckoutView with an empty stock map — why its stock fields are ignored", () => {
  const checkout = buildCheckoutView(cart, new Map());

  it("marks every line and group 'unknown', whatever the cart's badge says", () => {
    expect(checkout.groups.map((g) => g.availability)).toEqual([
      "unknown",
      "unknown",
    ]);
    expect(checkout.groups.flatMap((g) => g.lines.map((l) => l.stock))).toEqual(
      ["unknown", "unknown", "unknown", "unknown"],
    );
  });

  it("passes the cart's price-change mark through unchanged and keeps every available line", () => {
    expect(
      checkout.groups.flatMap((g) =>
        g.lines.map((l) => [l.productId, l.priceChanged]),
      ),
    ).toEqual([
      ["p1", false],
      ["p2", false],
      ["p3", true],
      ["p4", false],
    ]);
  });
});
