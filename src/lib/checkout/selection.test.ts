import { describe, expect, it } from "vitest";
import { readDirectChoice } from "@/lib/cart/modes";
import { placeOrderSchema } from "@/lib/schemas/checkout";
import { contractGroup, group, line, view } from "./fixture";
import { orderDraftOf, selectCheckout } from "./selection";

const LOCATION = "11111111-1111-4111-8111-111111111111";
const states = (selection: ReturnType<typeof selectCheckout>) =>
  selection.groups.map((g) => [g.group.supplierOrgId, g.mode, g.state]);

describe("selectCheckout", () => {
  it("orders a contract group directly by default and a group without a contract by card", () => {
    const selection = selectCheckout(
      view([contractGroup("a"), group("b")]),
      null,
    );
    expect(states(selection)).toEqual([
      ["a", "direct", "ordered"],
      ["b", "platform", "ordered"],
    ]);
    expect(selection.subOrderCount).toBe(2);
    expect(selection.leftCount).toBe(0);
    expect(selection.directGrossCents).toBe(1210);
    expect(selection.cardGrossCents).toBe(1210);
    expect(selection.grossCents).toBe(2420);
  });

  it("splits the total into card and direct", () => {
    const selection = selectCheckout(
      view([
        contractGroup("a", {
          lines: [line("a-1"), line("a-2", { quantity: 2 })],
        }),
        group("b"),
        contractGroup("c"),
      ]),
      readDirectChoice("a"),
    );
    expect(states(selection)).toEqual([
      ["a", "direct", "ordered"],
      ["b", "platform", "ordered"],
      ["c", "platform", "ordered"],
    ]);
    expect(selection.directGrossCents).toBe(2420);
    expect(selection.cardGrossCents).toBe(2420);
    expect(selection.netCents).toBe(4000);
    expect(selection.vatCents).toBe(840);
    expect(selection.grossCents).toBe(
      selection.cardGrossCents + selection.directGrossCents,
    );
  });

  it("ignores a direct choice for a group without an active contract", () => {
    const selection = selectCheckout(view([group("b")]), readDirectChoice("b"));
    expect(states(selection)).toEqual([["b", "platform", "ordered"]]);
  });

  it("keeps a group out when its supplier did not answer or has too little — the others are ordered", () => {
    const selection = selectCheckout(
      view([
        contractGroup("a", { availability: "unknown" }),
        contractGroup("b", { availability: "out_of_stock" }),
        contractGroup("c"),
        group("d", { availability: "out_of_stock" }),
      ]),
      null,
    );
    expect(states(selection)).toEqual([
      ["a", "direct", "stock_unknown"],
      ["b", "direct", "out_of_stock"],
      ["c", "direct", "ordered"],
      ["d", "platform", "out_of_stock"],
    ]);
    expect(selection.subOrderCount).toBe(1);
    expect(selection.grossCents).toBe(1210);
  });
});

describe("orderDraftOf", () => {
  it("holds only the ordered groups, with the lines and prices shown", () => {
    const selection = selectCheckout(
      view([
        contractGroup("a", {
          lines: [line("a-1", { quantity: 3, unitPriceCents: 250 })],
        }),
        group("b", { availability: "unknown" }),
      ]),
      null,
    );
    expect(orderDraftOf(selection, LOCATION)).toEqual({
      deliveryLocationId: LOCATION,
      groups: [
        {
          supplierOrgId: "a",
          mode: "direct",
          // The VAT rate shown goes with the price (A2).
          lines: [
            {
              productId: "a-1",
              quantity: 3,
              unitPriceCents: 250,
              vatRateBps: 2100,
            },
          ],
        },
      ],
    });
  });

  it("is null when nothing can be ordered", () => {
    const selection = selectCheckout(
      view([group("b", { availability: "out_of_stock" })]),
      null,
    );
    expect(orderDraftOf(selection, LOCATION)).toBeNull();
  });

  it("is an input placeOrder accepts (with a key and real product ids)", () => {
    const selection = selectCheckout(
      view([
        contractGroup("a", {
          lines: [line("22222222-2222-4222-8222-222222222222")],
        }),
      ]),
      null,
    );
    const parsed = placeOrderSchema.safeParse({
      idempotencyKey: "33333333-3333-4333-8333-333333333333",
      ...orderDraftOf(selection, LOCATION),
    });
    expect(parsed.success).toBe(true);
  });
});
