/**
 * /dev/style → "Cart": a sample `CartView` (D8-A1) with every state the cart page draws — one supplier group
 * per contract state (active, none, requested), a changed price, the four stock badges and a line that is no
 * longer on offer. Invented data; the amounts with VAT are computed by the real `cartAmounts`.
 */
import type {
  AvailableCartLine,
  CartSupplierGroup,
  CartView,
} from "@/lib/schemas/cart";

const line = (
  n: number,
  name: string,
  unitPriceCents: number,
  quantity: number,
  over: Partial<AvailableCartLine> = {},
): AvailableCartLine => ({
  available: true,
  productId: `00000000-0000-4000-8000-00000000000${n}`,
  sku: `UZORAK-${n}`,
  name,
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
  vatRateBps: 2100,
  stock: "in_stock",
  mainImage: null,
  ...over,
});

const group = (
  supplierOrgId: string,
  supplierName: string,
  agreement: CartSupplierGroup["agreement"],
  lines: AvailableCartLine[],
): CartSupplierGroup => ({
  supplierOrgId,
  supplierName,
  agreement,
  lines,
  subtotalCents: lines.reduce((sum, l) => sum + l.lineTotalCents, 0),
});

export function sampleCart(): CartView {
  const groups = [
    group(
      "sample-active",
      "Gastro Oprema d.o.o. (ugovor aktivan)",
      { status: "active", agreementId: "sample", paymentTermDays: 30 },
      [
        line(1, "Kuvarski nož Šef 20 cm", 2490, 2),
        line(2, "Daska za sječenje, bukva 40 × 30 cm", 1850, 4, {
          stock: "low_stock",
          priceChanged: true,
          unitPriceCentsSeen: 1790,
        }),
      ],
    ),
    group(
      "sample-none",
      "Stolni Servis d.o.o. (bez ugovora)",
      { status: "none" },
      [
        line(3, "Plitki tanjir Bokeljka Klasik 27 cm", 349, 24, {
          minOrderQty: 12,
          orderStep: 12,
          stock: "out_of_stock",
        }),
      ],
    ),
    group(
      "sample-requested",
      "Hotel Tekstil d.o.o. (zahtjev poslat)",
      { status: "requested", agreementId: "sample" },
      [
        line(4, "Peškir za ruke 50 × 100 cm, bijeli", 620, 10, {
          vatRateBps: 700,
          stock: "unknown",
        }),
      ],
    ),
  ];
  return {
    groups,
    unavailableLines: [
      {
        available: false,
        productId: "00000000-0000-4000-8000-000000000009",
        quantity: 6,
      },
    ],
    lineCount: 5,
    totalCents: groups.reduce((sum, g) => sum + g.subtotalCents, 0),
  };
}

/** The sample's quantities, for the pretend cart the steppers work on. */
export function sampleCartQuantities(view: CartView): Record<string, number> {
  return Object.fromEntries(
    [...view.groups.flatMap((g) => g.lines), ...view.unavailableLines].map(
      (l) => [l.productId, l.quantity],
    ),
  );
}
