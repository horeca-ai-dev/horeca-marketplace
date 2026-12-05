/**
 * money.ts — worked examples from money-vectors.json + fast-check properties (D2-B3).
 * The vectors file is the spec (computed by tools/money_vectors.py): if a test fails, money.ts is wrong.
 */
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  amountDueCents,
  cancellationLedgerEntries,
  checkoutLedgerEntries,
  commissionCents,
  ledgerBalance,
  ledgerKpis,
  ledgerTotals,
  lineAmounts,
  outstandingCents,
  paidCents,
  paymentStatus,
  payableCents,
  payoutFigures,
  roundDiv,
  sumAmounts,
  type LedgerEntryKind,
  type LedgerLine,
  type LineAmounts,
  type PurchaseMode,
} from "./money";

type VLine = {
  unit_price_cents: number;
  quantity: number;
  vat_rate_bps: number;
  line_net_cents: number;
  line_vat_cents: number;
  line_gross_cents: number;
};
type VSubOrder = {
  lines: VLine[];
  net_cents: number;
  vat_cents: number;
  gross_cents: number;
  commission_bps: number;
  commission_cents: number;
  payable_cents: number;
};

const vectors = JSON.parse(
  readFileSync(
    new URL("../../../docs/decisions-9-11/money-vectors.json", import.meta.url),
    "utf8",
  ),
) as {
  E1_single_line: VLine;
  E2_half_up_tie: VLine;
  E3_round_per_line: VSubOrder;
  E4_mixed_vat: VSubOrder;
  E5_three_supplier_checkout: {
    sub_orders: Record<string, VSubOrder>;
    order: { net_cents: number; vat_cents: number; gross_cents: number };
  };
  E6_commission_rounding: {
    net_cents: number;
    commission_bps: number;
    commission_cents: number;
  }[];
};

const line = (v: VLine) =>
  lineAmounts({
    unitPriceCents: v.unit_price_cents,
    quantity: v.quantity,
    vatRateBps: v.vat_rate_bps,
  });

function subOrder(v: VSubOrder) {
  const totals = sumAmounts(v.lines.map(line));
  const commission = commissionCents(totals.netCents, v.commission_bps);
  return {
    ...totals,
    commission,
    payable: payableCents(totals.grossCents, commission),
  };
}

describe("money vectors", () => {
  it.each([
    ["E1 single line", vectors.E1_single_line],
    ["E2 half-up tie", vectors.E2_half_up_tie],
  ])("%s", (_name, v) => {
    expect(line(v)).toEqual({
      netCents: v.line_net_cents,
      vatCents: v.line_vat_cents,
      grossCents: v.line_gross_cents,
    });
  });

  const subOrderCases: [string, VSubOrder][] = [
    ["E3 round per line", vectors.E3_round_per_line],
    ["E4 mixed VAT", vectors.E4_mixed_vat],
    ...Object.entries(vectors.E5_three_supplier_checkout.sub_orders).map(
      ([k, v]): [string, VSubOrder] => [`E5 sub-order ${k}`, v],
    ),
  ];
  it.each(subOrderCases)("%s", (_name, v) => {
    expect(subOrder(v)).toEqual({
      netCents: v.net_cents,
      vatCents: v.vat_cents,
      grossCents: v.gross_cents,
      commission: v.commission_cents,
      payable: v.payable_cents,
    });
  });

  it("E5 order totals are the sums of the sub-orders", () => {
    const e5 = vectors.E5_three_supplier_checkout;
    const order = sumAmounts(
      Object.values(e5.sub_orders).map((s) => sumAmounts(s.lines.map(line))),
    );
    expect(order).toEqual({
      netCents: e5.order.net_cents,
      vatCents: e5.order.vat_cents,
      grossCents: e5.order.gross_cents,
    });
  });

  it.each(vectors.E6_commission_rounding)(
    "E6 commission $net_cents × $commission_bps bps",
    (v) => {
      expect(commissionCents(v.net_cents, v.commission_bps)).toBe(
        v.commission_cents,
      );
    },
  );
});

// ── properties ──────────────────────────────────────────────────────────────
const price = fc.integer({ min: 0, max: 10_000_000 }); // up to 100,000.00 EUR per unit
const qty = fc.integer({ min: 1, max: 10_000 });
const vatBps = fc.constantFrom(2100, 1500, 700, 0);
const commissionBps = fc.integer({ min: 0, max: 10_000 });
const lineArb = fc.record({
  unitPriceCents: price,
  quantity: qty,
  vatRateBps: vatBps,
});

describe("money properties", () => {
  it("roundDiv is half-up: |n/d − r| ≤ 1/2, and an exact half rounds up", () => {
    fc.assert(
      // BigInt(…) instead of literals: tsconfig targets ES2017.
      fc.property(
        fc.bigInt({ min: BigInt(0), max: BigInt(10) ** BigInt(15) }),
        fc.bigInt({ min: BigInt(1), max: BigInt(10) ** BigInt(6) }),
        (n, d) => {
          const r = roundDiv(n, d);
          const one = BigInt(1);
          const two = BigInt(2);
          // (2r − 1)·d ≤ 2n < (2r + 1)·d  ⇔  r − 1/2 ≤ n/d < r + 1/2
          return (
            (two * r - one) * d <= two * n && two * n < (two * r + one) * d
          );
        },
      ),
    );
  });

  it("a line's gross is net + VAT, and VAT is the rounded exact value", () => {
    fc.assert(
      fc.property(lineArb, (l) => {
        const a = lineAmounts(l);
        const exactTimes2 = 2 * a.netCents * l.vatRateBps; // compare 2·vat·10000 with 2·net·bps (± 10000)
        return (
          a.netCents === l.unitPriceCents * l.quantity &&
          a.grossCents === a.netCents + a.vatCents &&
          Math.abs(2 * a.vatCents * 10_000 - exactTimes2) <= 10_000
        );
      }),
    );
  });

  it("sub-order: totals are sums of lines; payable + commission = gross; 0 ≤ commission ≤ net", () => {
    fc.assert(
      fc.property(
        fc.array(lineArb, { minLength: 1, maxLength: 20 }),
        commissionBps,
        (lines, bps) => {
          const amounts: LineAmounts[] = lines.map(lineAmounts);
          const s = sumAmounts(amounts);
          const c = commissionCents(s.netCents, bps);
          const p = payableCents(s.grossCents, c);
          return (
            s.grossCents ===
              amounts.reduce((sum, a) => sum + a.grossCents, 0) &&
            p + c === s.grossCents &&
            c >= 0 &&
            c <= s.netCents
          );
        },
      ),
    );
  });

  it("rejects floats and negative amounts", () => {
    expect(() =>
      lineAmounts({ unitPriceCents: 12.5, quantity: 1, vatRateBps: 2100 }),
    ).toThrow(RangeError);
    expect(() =>
      lineAmounts({ unitPriceCents: -1, quantity: 1, vatRateBps: 2100 }),
    ).toThrow(RangeError);
    expect(() => commissionCents(100, 650.5)).toThrow(RangeError);
  });
});

// ── decision 012: purchase modes, ledger entries, payment status ──────────────────────────────────────────
type V012SubOrder = {
  mode: PurchaseMode;
  gross_cents: number;
  commission_cents: number;
  entries: [string, number][];
  balance_cents: number;
};
const v012 = JSON.parse(
  readFileSync(new URL("./money-vectors-012.json", import.meta.url), "utf8"),
) as {
  E11_mixed_modes: {
    sub_orders: Record<string, V012SubOrder>;
    order_gross_cents: number;
    amount_due_cents: number;
    c_balance_after_commission_payment_cents: number;
  };
  E12_cancellations: {
    b_cancels_while_paid: {
      reversal_entries: [string, number][];
      b_balance_cents: number;
      paid_cents: number;
      amount_due_after_cents: number;
      status_before_refund: string;
      paid_after_refund_cents: number;
      status_after_refund: string;
    };
    c_cancels_direct: {
      reversal_entries: [string, number][];
      c_balance_cents: number;
      amount_due_unchanged_cents: number;
    };
  };
};

const moneyOf = (v: V012SubOrder) => ({
  mode: v.mode,
  grossCents: v.gross_cents,
  commissionCents: v.commission_cents,
});
const asPairs = (lines: LedgerLine[]) =>
  lines.map((l) => [l.type, l.amountCents]);

describe("E11 mixed modes (money-vectors-012.json)", () => {
  const e11 = v012.E11_mixed_modes;

  it.each(Object.entries(e11.sub_orders))(
    "sub-order %s: checkout entries and balance",
    (_name, v) => {
      const entries = checkoutLedgerEntries(moneyOf(v));
      expect(asPairs(entries)).toEqual(v.entries);
      expect(ledgerBalance(entries)).toBe(v.balance_cents);
    },
  );

  it("the sub-order amounts of E11 are the E5 amounts (C ordered directly)", () => {
    // Ties E11 back to the arithmetic of E5, so the two vector files cannot drift apart.
    const e5 = vectors.E5_three_supplier_checkout.sub_orders;
    for (const key of ["A", "B", "C"]) {
      const s = subOrder(e5[key]!);
      const v = e11.sub_orders[key]!;
      expect(s.grossCents).toBe(v.gross_cents);
      expect(s.commission).toBe(v.commission_cents);
    }
  });

  it("order gross is 240306 but the amount due is the platform part only: 228690", () => {
    const subs = Object.values(e11.sub_orders).map((v) => ({
      mode: v.mode,
      cancelled: false,
      grossCents: v.gross_cents,
    }));
    expect(subs.reduce((sum, s) => sum + s.grossCents, 0)).toBe(
      e11.order_gross_cents,
    );
    expect(amountDueCents(subs)).toBe(e11.amount_due_cents);
  });

  it("C's commission payment brings its balance to 0", () => {
    const c = e11.sub_orders.C!;
    const entries = [
      ...checkoutLedgerEntries(moneyOf(c)),
      { amountCents: -c.balance_cents }, // commission_payment: + what C paid
    ];
    expect(ledgerBalance(entries)).toBe(
      e11.c_balance_after_commission_payment_cents,
    );
  });
});

describe("E12 cancellations (money-vectors-012.json)", () => {
  const e12 = v012.E12_cancellations;
  const e11 = v012.E11_mixed_modes;

  it("B cancels while paid: reversals bring B to 0 and the buyer is owed a refund", () => {
    const b = e12.b_cancels_while_paid;
    const sb = moneyOf(e11.sub_orders.B!);
    const reversal = cancellationLedgerEntries(sb);
    expect(asPairs(reversal)).toEqual(b.reversal_entries);
    expect(ledgerBalance([...checkoutLedgerEntries(sb), ...reversal])).toBe(
      b.b_balance_cents,
    );

    const after = amountDueCents([
      { mode: "platform", cancelled: false, grossCents: 192390 },
      { mode: "platform", cancelled: true, grossCents: 36300 },
      { mode: "direct", cancelled: false, grossCents: 11616 },
    ]);
    expect(after).toBe(b.amount_due_after_cents);
    expect(paymentStatus(after, b.paid_cents)).toBe(b.status_before_refund);
    expect(paymentStatus(after, b.paid_after_refund_cents)).toBe(
      b.status_after_refund,
    );
  });

  it("C cancels (direct): only the commission is reversed; the amount due does not move", () => {
    const c = e12.c_cancels_direct;
    const sc = moneyOf(e11.sub_orders.C!);
    const reversal = cancellationLedgerEntries(sc);
    expect(asPairs(reversal)).toEqual(c.reversal_entries);
    expect(ledgerBalance([...checkoutLedgerEntries(sc), ...reversal])).toBe(
      c.c_balance_cents,
    );
    expect(
      amountDueCents([
        { mode: "platform", cancelled: false, grossCents: 192390 },
        { mode: "platform", cancelled: false, grossCents: 36300 },
        { mode: "direct", cancelled: true, grossCents: 11616 },
      ]),
    ).toBe(c.amount_due_unchanged_cents);
  });
});

describe("paymentStatus", () => {
  it.each([
    [228690, 0, "unpaid"],
    [228690, 100, "unpaid"],
    [228690, 228690, "paid"],
    [192390, 228690, "refund_due"],
    [0, 0, "not_applicable"],
    [0, 36300, "refund_due"], // every platform part cancelled after payment: the buyer is still owed money
  ] as const)("due %i, paid %i → %s", (due, paid, expected) => {
    expect(paymentStatus(due, paid)).toBe(expected);
  });

  it("rejects negative or fractional amounts", () => {
    expect(() => paymentStatus(-1, 0)).toThrow(RangeError);
    expect(() => paymentStatus(100, 0.5)).toThrow(RangeError);
  });

  it("property (D11-B3): each status holds exactly when its rule does", () => {
    const amount = fc.oneof(
      fc.constant(0),
      fc.integer({ min: 1, max: 100 }),
      fc.integer({ min: 0, max: 100_000_000 }),
    );
    fc.assert(
      fc.property(amount, amount, (due, paid) => {
        const status = paymentStatus(due, paid);
        expect(status === "refund_due").toBe(paid > due);
        expect(status === "not_applicable").toBe(due === 0 && paid === 0);
        expect(status === "paid").toBe(due > 0 && paid === due);
        expect(status === "unpaid").toBe(paid < due);
      }),
    );
    // And when paid = due is generated on purpose (two random numbers rarely meet).
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000_000 }), (due) => {
        expect(paymentStatus(due, due)).toBe(
          due === 0 ? "not_applicable" : "paid",
        );
      }),
    );
  });
});

describe("ledger functions reject bad input", () => {
  it("commission above gross", () => {
    expect(() =>
      checkoutLedgerEntries({
        mode: "platform",
        grossCents: 100,
        commissionCents: 101,
      }),
    ).toThrow(RangeError);
  });
  it("a fractional ledger amount", () => {
    expect(() => ledgerBalance([{ amountCents: 1.5 }])).toThrow(RangeError);
  });
});

describe("ledger properties", () => {
  const modeArb = fc.constantFrom<PurchaseMode>("direct", "platform");
  const subOrderArb = fc
    .record({
      lines: fc.array(lineArb, { minLength: 1, maxLength: 10 }),
      bps: commissionBps,
      mode: modeArb,
    })
    .map(({ lines, bps, mode }) => {
      const totals = sumAmounts(lines.map(lineAmounts));
      return {
        mode,
        grossCents: totals.grossCents,
        commissionCents: commissionCents(totals.netCents, bps),
      };
    })
    .filter((s) => s.grossCents > 0);

  it("platform: the entries leave the supplier gross − commission (= payable)", () => {
    fc.assert(
      fc.property(subOrderArb, (s) => {
        fc.pre(s.mode === "platform");
        return (
          ledgerBalance(checkoutLedgerEntries(s)) ===
          payableCents(s.grossCents, s.commissionCents)
        );
      }),
    );
  });

  it("direct: the entries sum to −commission (a negative balance is allowed)", () => {
    fc.assert(
      fc.property(subOrderArb, (s) => {
        fc.pre(s.mode === "direct");
        return ledgerBalance(checkoutLedgerEntries(s)) === -s.commissionCents;
      }),
    );
  });

  it("a cancelled sub-order's entries sum to 0, in both modes", () => {
    fc.assert(
      fc.property(
        subOrderArb,
        (s) =>
          ledgerBalance([
            ...checkoutLedgerEntries(s),
            ...cancellationLedgerEntries(s),
          ]) === 0,
      ),
    );
  });

  it("every entry obeys the database sign rule, and direct never books a sale", () => {
    fc.assert(
      fc.property(subOrderArb, (s) => {
        const all = [
          ...checkoutLedgerEntries(s),
          ...cancellationLedgerEntries(s),
        ];
        const signsOk = all.every(
          (e) =>
            (e.type === "sale" && e.amountCents > 0) ||
            (e.type === "sale_reversal" && e.amountCents < 0) ||
            (e.type === "commission" && e.amountCents <= 0) ||
            (e.type === "commission_reversal" && e.amountCents >= 0),
        );
        const noDirectSale =
          s.mode === "platform" ||
          all.every((e) => e.type !== "sale" && e.type !== "sale_reversal");
        return signsOk && noDirectSale;
      }),
    );
  });

  it("ledger balance does not depend on the order of the entries", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1_000_000, max: 1_000_000 }), {
          maxLength: 30,
        }),
        (amounts) => {
          const entries = amounts.map((amountCents) => ({ amountCents }));
          return (
            ledgerBalance(entries) === ledgerBalance([...entries].reverse())
          );
        },
      ),
    );
  });

  it("amount due counts only non-cancelled platform sub-orders; the status follows the rule", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            mode: modeArb,
            cancelled: fc.boolean(),
            grossCents: fc.integer({ min: 0, max: 5_000_000 }),
          }),
          { maxLength: 6 },
        ),
        fc.integer({ min: 0, max: 20_000_000 }),
        (subs, paid) => {
          const expected = subs
            .filter((s) => s.mode === "platform" && !s.cancelled)
            .reduce((sum, s) => sum + s.grossCents, 0);
          const due = amountDueCents(subs);
          const expectedStatus =
            paid > due
              ? "refund_due"
              : due === 0
                ? "not_applicable"
                : paid === due
                  ? "paid"
                  : "unpaid";
          return (
            due === expected && paymentStatus(due, paid) === expectedStatus
          );
        },
      ),
    );
  });
});

describe("ledgerTotals / ledgerKpis (D11-B1, money-rules.md §4)", () => {
  // E11's supplier A (platform) and C (direct), then admin entries on top.
  const e11 = v012.E11_mixed_modes;
  const a = e11.sub_orders.A!;
  const c = e11.sub_orders.C!;

  it("platform supplier: balance = gross − commission, commission counted positive", () => {
    const totals = ledgerTotals(checkoutLedgerEntries(moneyOf(a)));
    expect(totals).toEqual({
      balanceCents: a.gross_cents - a.commission_cents,
      commissionCents: a.commission_cents,
      paidOutCents: 0,
      commissionPaidCents: 0,
    });
  });

  it("direct supplier: negative balance until the commission payment brings it to 0", () => {
    const booked = checkoutLedgerEntries(moneyOf(c));
    expect(ledgerTotals(booked).balanceCents).toBe(-c.commission_cents);
    const paid = ledgerTotals([
      ...booked,
      { type: "commission_payment", amountCents: c.commission_cents },
    ]);
    expect(paid).toEqual({
      balanceCents: e11.c_balance_after_commission_payment_cents,
      commissionCents: c.commission_cents,
      paidOutCents: 0,
      commissionPaidCents: c.commission_cents,
    });
  });

  it("a cancelled sub-order adds 0 to the balance and 0 to the commission", () => {
    const totals = ledgerTotals([
      ...checkoutLedgerEntries(moneyOf(a)),
      ...cancellationLedgerEntries(moneyOf(a)),
    ]);
    expect(totals.balanceCents).toBe(0);
    expect(totals.commissionCents).toBe(0);
  });

  it("payouts lower the balance and count as paid out; adjustments only move the balance", () => {
    const totals = ledgerTotals([
      { type: "sale", amountCents: 10_000 },
      { type: "commission", amountCents: -800 },
      { type: "payout", amountCents: -5_000 },
      { type: "adjustment", amountCents: -150 },
      { type: "adjustment", amountCents: 50 },
    ]);
    expect(totals).toEqual({
      balanceCents: 4_100,
      commissionCents: 800,
      paidOutCents: 5_000,
      commissionPaidCents: 0,
    });
  });

  it("one sum per type gives the same totals as the single entries (the SQL path)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            type: fc.constantFrom(
              "sale",
              "commission",
              "sale_reversal",
              "commission_reversal",
              "payout",
              "adjustment",
              "commission_payment",
            ) as fc.Arbitrary<LedgerEntryKind>,
            amountCents: fc.integer({ min: -1e9, max: 1e9 }),
          }),
        ),
        (entries) => {
          const byType = new Map<LedgerEntryKind, number>();
          for (const e of entries)
            byType.set(e.type, (byType.get(e.type) ?? 0) + e.amountCents);
          const sums = [...byType].map(([type, amountCents]) => ({
            type,
            amountCents,
          }));
          const totals = ledgerTotals(entries);
          expect(ledgerTotals(sums)).toEqual(totals);
          expect(totals.balanceCents).toBe(ledgerBalance(entries));
        },
      ),
    );
  });

  it("refuses a fractional amount", () => {
    expect(() =>
      ledgerTotals([{ type: "adjustment", amountCents: 1.5 }]),
    ).toThrow(RangeError);
  });

  it("KPIs: positive and negative balances are summed apart, never netted", () => {
    const supplier = (
      balanceCents: number,
      commissionCents = 0,
      paidOutCents = 0,
      availableForPayoutCents = Math.max(balanceCents, 0),
    ) => ({
      balanceCents,
      commissionCents,
      paidOutCents,
      commissionPaidCents: 0,
      availableForPayoutCents,
    });
    expect(
      ledgerKpis([
        supplier(10_000, 800, 2_000),
        supplier(-300, 300),
        supplier(0),
        supplier(2_500, 100),
      ]),
    ).toEqual({
      owedToSuppliersCents: 12_500,
      awaitingCardPaymentCents: 0,
      owedBySuppliersCents: 300,
      commissionCents: 1_200,
      paidOutCents: 2_000,
    });
    expect(ledgerKpis([])).toEqual({
      owedToSuppliersCents: 0,
      awaitingCardPaymentCents: 0,
      owedBySuppliersCents: 0,
      commissionCents: 0,
      paidOutCents: 0,
    });
  });

  it("KPIs: the part of 'owed to suppliers' still awaiting card payment (shown apart, never subtracted)", () => {
    const supplier = (balanceCents: number, awaiting: number) => ({
      balanceCents,
      commissionCents: 0,
      paidOutCents: 0,
      commissionPaidCents: 0,
      ...payoutFigures(balanceCents, awaiting),
    });
    const kpis = ledgerKpis([
      supplier(10_000, 6_000), // 6 000 of its 10 000 not collected yet
      supplier(2_500, 4_000), // awaits more than its balance (direct commission netted): all 2 500
      supplier(-300, 500), // owes the platform: not part of "owed to suppliers"
      supplier(700, 0),
    ]);
    expect(kpis.owedToSuppliersCents).toBe(13_200);
    expect(kpis.awaitingCardPaymentCents).toBe(6_000 + 2_500);
    expect(kpis.owedBySuppliersCents).toBe(300);
  });
});

describe("paidCents / outstandingCents (D11-B2: what is still to pay by card)", () => {
  it("paid = receipts − refunds; refunds above the receipts are refused", () => {
    expect(paidCents([])).toBe(0);
    expect(
      paidCents([
        { type: "receipt", amountCents: 5055 },
        { type: "refund", amountCents: 1210 },
        { type: "refund", amountCents: 45 },
      ]),
    ).toBe(3800);
    expect(() => paidCents([{ type: "refund", amountCents: 1 }])).toThrow(
      RangeError,
    );
    expect(() => paidCents([{ type: "receipt", amountCents: 0.5 }])).toThrow(
      RangeError,
    );
  });

  it("outstanding = due − paid only while unpaid; 0 when paid, nothing due, or a refund is owed", () => {
    expect(outstandingCents(5055, 0)).toBe(5055);
    expect(outstandingCents(5055, 55)).toBe(5000);
    expect(outstandingCents(5055, 5055)).toBe(0); // paid
    expect(outstandingCents(0, 0)).toBe(0); // not_applicable (direct only / all cancelled)
    expect(outstandingCents(1000, 5055)).toBe(0); // refund_due
  });

  it("property: outstanding + paid = due whenever the order is unpaid, and outstanding is never negative", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        (due, paid) => {
          const rest = outstandingCents(due, paid);
          expect(rest).toBeGreaterThanOrEqual(0);
          if (paymentStatus(due, paid) === "unpaid") {
            expect(rest + paid).toBe(due);
          } else {
            expect(rest).toBe(0);
          }
        },
      ),
    );
  });
});

describe("payoutFigures (#200: card money booked at checkout is not yet collected)", () => {
  it("available = balance − awaiting card payment", () => {
    // Alfa: an unpaid card sub-order (payable 11 300) and a paid one (payable 5 000).
    expect(payoutFigures(16_300, 11_300)).toEqual({
      awaitingCardPaymentCents: 11_300,
      availableForPayoutCents: 5_000,
    });
    expect(payoutFigures(16_300, 0).availableForPayoutCents).toBe(16_300);
  });

  it("never below 0: a negative balance or one smaller than the awaiting part allows no payout", () => {
    expect(payoutFigures(-400, 0).availableForPayoutCents).toBe(0);
    expect(payoutFigures(3_000, 11_300).availableForPayoutCents).toBe(0);
    expect(payoutFigures(11_300, 11_300).availableForPayoutCents).toBe(0);
  });

  it("property: 0 ≤ available ≤ max(balance, 0), and available + awaiting ≥ balance", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1e12, max: 1e12 }),
        fc.integer({ min: 0, max: 1e12 }),
        (balance, awaiting) => {
          const { availableForPayoutCents: available } = payoutFigures(
            balance,
            awaiting,
          );
          expect(available).toBeGreaterThanOrEqual(0);
          expect(available).toBeLessThanOrEqual(Math.max(balance, 0));
          expect(available + awaiting).toBeGreaterThanOrEqual(balance);
        },
      ),
    );
  });

  it("refuses a negative or fractional awaiting part and a fractional balance", () => {
    expect(() => payoutFigures(1_000, -1)).toThrow(RangeError);
    expect(() => payoutFigures(1_000, 0.5)).toThrow(RangeError);
    expect(() => payoutFigures(1.5, 0)).toThrow(RangeError);
  });
});
