/**
 * A sample `OrderDetail` (D9-A2): the unit tests of src/lib/orders and the /dev preview of the confirmation page use
 * it, because `getOrder` is a stub until D10-B1b. Typed against the contract (`satisfies OrderDetail`): when the
 * contract changes, this file stops compiling.
 *
 * Invented data — no real company, person or product. Ids are low-entropy on purpose (secret scanners flag random-
 * looking values). Nothing outside tests and /dev imports this file.
 *
 * Three sub-orders, one of each kind the page draws differently:
 *   -1  direct, pending                       Alfa: 2 × 10,00 € at 21 % + 3 × 3,33 € at 7 %
 *   -2  platform, pending, order unpaid       Beta: 1 × 25,00 € at 21 %
 *   -3  platform, cancelled with a reason     Gama: 4 × 1,50 € at 21 %
 * Every amount is the sum of the rounded lines (money-rules.md); the order's split is "as placed" (-3 included).
 */
import type {
  OrderDetail,
  OrderLine,
  OrderSubOrder,
} from "@/lib/schemas/order";

const ALFA_LINES: OrderLine[] = [
  {
    sku: "ALF-KAFA-1",
    name: "Kafa u zrnu, espresso mješavina 1 kg",
    unit: "kg",
    quantity: 2,
    unitPriceCents: 1000,
    vatRateBps: 2100,
    netCents: 2000,
    vatCents: 420,
    grossCents: 2420,
  },
  {
    sku: "ALF-ŠEĆ-5",
    name: "Šećer u kesicama, 5 g — kutija",
    unit: "box",
    quantity: 3,
    unitPriceCents: 333,
    vatRateBps: 700,
    netCents: 999,
    vatCents: 70,
    grossCents: 1069,
  },
];

const DIRECT: OrderSubOrder = {
  id: "22222222-2222-4222-8222-222222222222",
  number: "ORD-2026-000042-1",
  supplierOrgId: "sample-supplier-alfa",
  supplierName: "Alfa Đurđevak d.o.o.",
  mode: "direct",
  status: "pending",
  paymentStatus: null,
  cancelReason: null,
  netCents: 2999,
  vatCents: 490,
  grossCents: 3489,
  lines: ALFA_LINES,
  history: [
    {
      fromStatus: null,
      toStatus: "pending",
      at: "2026-12-01T13:32:00.000Z",
      by: "buyer",
      note: null,
    },
  ],
};

const PLATFORM: OrderSubOrder = {
  id: "33333333-3333-4333-8333-333333333333",
  number: "ORD-2026-000042-2",
  supplierOrgId: "sample-supplier-beta",
  supplierName: "Beta Čokolada d.o.o.",
  mode: "platform",
  status: "pending",
  paymentStatus: "unpaid",
  cancelReason: null,
  netCents: 2500,
  vatCents: 525,
  grossCents: 3025,
  lines: [
    {
      sku: "BET-ČOK-70",
      name: "Tamna čokolada 70 % za poslastičarstvo, 2,5 kg",
      unit: "piece",
      quantity: 1,
      unitPriceCents: 2500,
      vatRateBps: 2100,
      netCents: 2500,
      vatCents: 525,
      grossCents: 3025,
    },
  ],
  history: [
    {
      fromStatus: null,
      toStatus: "pending",
      at: "2026-12-01T13:32:00.000Z",
      by: "buyer",
      note: null,
    },
  ],
};

const CANCELLED: OrderSubOrder = {
  id: "44444444-4444-4444-8444-444444444444",
  number: "ORD-2026-000042-3",
  supplierOrgId: "sample-supplier-gama",
  supplierName: "Gama Žitopromet d.o.o.",
  mode: "platform",
  status: "cancelled",
  paymentStatus: "unpaid",
  cancelReason: "Dobavljač trenutno nema robu na stanju.",
  netCents: 600,
  vatCents: 126,
  grossCents: 726,
  lines: [
    {
      sku: "GAM-BRAŠ-1",
      name: "Brašno T-400, 1 kg",
      unit: "pack",
      quantity: 4,
      unitPriceCents: 150,
      vatRateBps: 2100,
      netCents: 600,
      vatCents: 126,
      grossCents: 726,
    },
  ],
  history: [
    {
      fromStatus: null,
      toStatus: "pending",
      at: "2026-12-01T13:32:00.000Z",
      by: "buyer",
      note: null,
    },
    {
      fromStatus: "pending",
      toStatus: "cancelled",
      at: "2026-12-01T15:05:00.000Z",
      by: "supplier",
      note: "Dobavljač trenutno nema robu na stanju.",
    },
  ],
};

export const SAMPLE_SUB_ORDERS = { DIRECT, PLATFORM, CANCELLED } as const;

export const SAMPLE_ORDER = {
  id: "11111111-1111-4111-8111-111111111111",
  number: "ORD-2026-000042",
  placedAt: "2026-12-01T13:32:00.000Z",
  status: "in_progress",
  paymentStatus: "unpaid",
  netCents: 6099,
  vatCents: 1141,
  grossCents: 7240,
  platformGrossCents: 3751,
  directGrossCents: 3489,
  buyer: {
    legal_name: "Hotel Primjer d.o.o.",
    tax_id: "00000000",
    vat_number: null,
    address_line: "Obala bb",
    city: "Budva",
    postal_code: "85310",
    country: "ME",
  },
  delivery: {
    label: "Hotel — kuhinja",
    address_line: "Obala bb",
    city: "Budva",
    postal_code: "85310",
    country: "ME",
    contact_name: "Recepcija",
    contact_phone: "+382 00 000 000",
  },
  subOrders: [DIRECT, PLATFORM, CANCELLED],
  proforma: null,
} satisfies OrderDetail;
