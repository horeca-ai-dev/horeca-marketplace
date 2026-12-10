/** Checkout views for the unit tests of src/lib/checkout (D9-A1). Amounts are simple on purpose: VAT 21 %. */
import type {
  CheckoutGroup,
  CheckoutLine,
  CheckoutView,
} from "@/lib/schemas/checkout";

export function line(
  productId: string,
  over: Partial<CheckoutLine> = {},
): CheckoutLine {
  return {
    productId,
    sku: `SKU-${productId}`,
    name: `Proizvod ${productId}`,
    unit: "piece",
    quantity: 1,
    unitPriceCents: 1000,
    priceSource: "base",
    priceChanged: false,
    vatRateBps: 2100,
    netCents: 1000,
    vatCents: 210,
    grossCents: 1210,
    stock: "ok",
    ...over,
  };
}

/** A group whose amounts are the sums of its lines (as `buildCheckoutView` makes them). */
export function group(
  supplierOrgId: string,
  over: Partial<CheckoutGroup> = {},
): CheckoutGroup {
  const lines = over.lines ?? [line(`${supplierOrgId}-1`)];
  const sum = (key: "netCents" | "vatCents" | "grossCents") =>
    lines.reduce((total, l) => total + l[key], 0);
  return {
    supplierOrgId,
    supplierName: `Dobavljač ${supplierOrgId}`,
    agreement: { status: "none" },
    modes: ["platform"],
    availability: "ok",
    netCents: sum("netCents"),
    vatCents: sum("vatCents"),
    grossCents: sum("grossCents"),
    ...over,
    lines,
  };
}

/** A group under an active contract: both modes are possible. */
export function contractGroup(
  supplierOrgId: string,
  over: Partial<CheckoutGroup> = {},
): CheckoutGroup {
  return group(supplierOrgId, {
    agreement: {
      status: "active",
      agreementId: `agr-${supplierOrgId}`,
      paymentTermDays: 30,
    },
    modes: ["direct", "platform"],
    ...over,
  });
}

export function view(groups: CheckoutGroup[]): CheckoutView {
  const sum = (key: "netCents" | "vatCents" | "grossCents") =>
    groups.reduce((total, g) => total + g[key], 0);
  return {
    groups,
    netCents: sum("netCents"),
    vatCents: sum("vatCents"),
    grossCents: sum("grossCents"),
  };
}
