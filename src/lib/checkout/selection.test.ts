import { describe, expect, it } from "vitest";
import { readDirectChoice } from "@/lib/cart/modes";
import { placeOrderSchema } from "@/lib/schemas/checkout";
import { contractGroup, group, line, view } from "./fixture";
import {
  CARD_CHECKOUT_ENABLED,
  forcedDirectParam,
  orderDraftOf,
  selectCheckout,
} from "./selection";

const LOCATION = "11111111-1111-4111-8111-111111111111";
const states = (selection: ReturnType<typeof selectCheckout>) =>
  selection.groups.map((g) => [g.group.supplierOrgId, g.mode, g.state]);

describe("selectCheckout", () => {
  it("card payment is on: the payment integration (D11-B2) and the hosted card page (D10-A3) exist", () => {
    expect(CARD_CHECKOUT_ENABLED).toBe(true);
  });

  it("orders a contract group directly by default and keeps a card group out while card is off", () => {
    const selection = selectCheckout(
      view([contractGroup("a"), group("b")]),
      null,
      false,
    );
    expect(states(selection)).toEqual([
      ["a", "direct", "ordered"],
      ["b", "platform", "card_unavailable"],
    ]);
    expect(selection.subOrderCount).toBe(1);
    expect(selection.leftCount).toBe(1);
    expect(selection.directGrossCents).toBe(1210);
    expect(selection.cardGrossCents).toBe(0);
    expect(selection.grossCents).toBe(1210);
  });

  it("splits the total into card and direct once card payment exists", () => {
    const selection = selectCheckout(
      view([
        contractGroup("a", {
          lines: [line("a-1"), line("a-2", { quantity: 2 })],
        }),
        group("b"),
        contractGroup("c"),
      ]),
      readDirectChoice("a"),
      true,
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
    const selection = selectCheckout(
      view([group("b")]),
      readDirectChoice("b"),
      true,
    );
    expect(states(selection)).toEqual([["b", "platform", "ordered"]]);
  });

  it("keeps a group out when its supplier did not answer or has too little — the others are ordered", () => {
    const selection = selectCheckout(
      view([
        contractGroup("a", { availability: "unknown" }),
        contractGroup("b", { availability: "out_of_stock" }),
        contractGroup("c"),
      ]),
      null,
      true,
    );
    expect(states(selection)).toEqual([
      ["a", "direct", "stock_unknown"],
      ["b", "direct", "out_of_stock"],
      ["c", "direct", "ordered"],
    ]);
    expect(selection.subOrderCount).toBe(1);
    expect(selection.grossCents).toBe(1210);
  });

  it("card off: a contract group is direct and orderable even when the URL says card", () => {
    for (const choice of ["", "other"]) {
      const selection = selectCheckout(
        view([contractGroup("a")]),
        readDirectChoice(choice),
        false,
      );
      expect(states(selection)).toEqual([["a", "direct", "ordered"]]);
      expect(selection.directGrossCents).toBe(1210);
    }
  });

  it("card off: a group without an active contract cannot be ordered, whatever its stock", () => {
    const selection = selectCheckout(
      view([
        group("b", { availability: "unknown" }),
        group("c", { availability: "out_of_stock" }),
        group("d", { agreement: { status: "requested", agreementId: "r" } }),
      ]),
      null,
      false,
    );
    expect(states(selection)).toEqual([
      ["b", "platform", "card_unavailable"],
      ["c", "platform", "card_unavailable"],
      ["d", "platform", "card_unavailable"],
    ]);
    expect(selection.subOrderCount).toBe(0);
    expect(orderDraftOf(selection, LOCATION)).toBeNull();
  });

  it("card off: a contract group still names its stock problem", () => {
    const selection = selectCheckout(
      view([contractGroup("a", { availability: "unknown" })]),
      readDirectChoice(""),
      false,
    );
    expect(states(selection)).toEqual([["a", "direct", "stock_unknown"]]);
  });
});

describe("forcedDirectParam", () => {
  const cart = view([contractGroup("a"), group("b"), contractGroup("c")]);

  it("card off: the address must name every contract group as direct", () => {
    expect(forcedDirectParam(cart, "", false)).toBe("a,c");
    expect(forcedDirectParam(cart, "a", false)).toBe("a,c");
    expect(forcedDirectParam(cart, "c,a,x", false)).toBe("a,c");
    expect(forcedDirectParam(view([group("b")]), "b", false)).toBe("");
  });

  it("needs no change when the address already says so, or has no choice at all", () => {
    expect(forcedDirectParam(cart, "a,c", false)).toBeNull();
    expect(forcedDirectParam(cart, null, false)).toBeNull();
    expect(forcedDirectParam(view([group("b")]), "", false)).toBeNull();
  });

  it("card on: the buyer's choice stands", () => {
    expect(forcedDirectParam(cart, "", true)).toBeNull();
    expect(forcedDirectParam(cart, "a", true)).toBeNull();
  });
});

describe("orderDraftOf", () => {
  it("holds only the ordered groups, with the lines and prices shown", () => {
    const selection = selectCheckout(
      view([
        contractGroup("a", {
          lines: [line("a-1", { quantity: 3, unitPriceCents: 250 })],
        }),
        group("b"),
      ]),
      null,
      false,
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
    const selection = selectCheckout(view([group("b")]), null, false);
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
      false,
    );
    const parsed = placeOrderSchema.safeParse({
      idempotencyKey: "33333333-3333-4333-8333-333333333333",
      ...orderDraftOf(selection, LOCATION),
    });
    expect(parsed.success).toBe(true);
  });
});
