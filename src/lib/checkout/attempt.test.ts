import { describe, expect, it } from "vitest";
import { attemptFor, fingerprintOf } from "./attempt";
import type { OrderDraft } from "./selection";

const draft = (over: Partial<OrderDraft> = {}): OrderDraft => ({
  deliveryLocationId: "loc-1",
  groups: [
    {
      supplierOrgId: "a",
      mode: "direct",
      lines: [
        { productId: "p1", quantity: 2, unitPriceCents: 500, vatRateBps: 2100 },
        { productId: "p2", quantity: 1, unitPriceCents: 900, vatRateBps: 2100 },
      ],
    },
    {
      supplierOrgId: "b",
      mode: "platform",
      lines: [
        { productId: "p3", quantity: 1, unitPriceCents: 100, vatRateBps: 2100 },
      ],
    },
  ],
  ...over,
});

function keys() {
  let n = 0;
  return () => `key-${++n}`;
}

describe("attemptFor", () => {
  it("a double click sends the same key: the same draft keeps its attempt", () => {
    const newKey = keys();
    const first = attemptFor(null, draft(), newKey);
    const second = attemptFor(first, draft(), newKey);
    expect(first.key).toBe("key-1");
    expect(second).toBe(first);
  });

  it("the order of groups and lines on screen does not make it another draft", () => {
    const reordered = draft();
    reordered.groups.reverse();
    reordered.groups[1]!.lines.reverse();
    expect(fingerprintOf(reordered)).toBe(fingerprintOf(draft()));
  });

  it("another location, mode, quantity or price is another draft: a new key", () => {
    const newKey = keys();
    const first = attemptFor(null, draft(), newKey);
    const others: OrderDraft[] = [
      draft({ deliveryLocationId: "loc-2" }),
      draft({ groups: [{ ...draft().groups[0]!, mode: "platform" }] }),
      draft({ groups: [draft().groups[0]!] }),
    ];
    const changedPrice = draft();
    changedPrice.groups[0]!.lines[0]!.unitPriceCents = 501;
    const changedQuantity = draft();
    changedQuantity.groups[0]!.lines[0]!.quantity = 3;
    for (const other of [...others, changedPrice, changedQuantity]) {
      const next = attemptFor(first, other, newKey);
      expect(next.key).not.toBe(first.key);
      expect(next.fingerprint).not.toBe(first.fingerprint);
    }
  });
});
