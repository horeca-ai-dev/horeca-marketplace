import { describe, expect, it } from "vitest";
import { purchaseMode } from "@/server/db/schema";
import {
  CHECKOUT_MAX_LINES,
  PURCHASE_MODES,
  placeOrderSchema,
  type PlaceOrderInput,
} from "./checkout";

const KEY = "11111111-1111-4111-8111-111111111111";
const LOCATION = "22222222-2222-4222-8222-222222222222";
const productId = (n: number) =>
  `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;

const valid = (over: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  idempotencyKey: KEY,
  deliveryLocationId: LOCATION,
  groups: [
    {
      supplierOrgId: "org-alfa",
      mode: "direct",
      lines: [
        {
          productId: productId(1),
          quantity: 6,
          unitPriceCents: 1000,
          vatRateBps: 2100,
        },
      ],
    },
    {
      supplierOrgId: "org-beta",
      mode: "platform",
      lines: [
        {
          productId: productId(2),
          quantity: 1,
          unitPriceCents: 0,
          vatRateBps: 2100,
        },
      ],
    },
  ],
  ...over,
});

const fieldsOf = (input: unknown) => {
  const result = placeOrderSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
};

describe("placeOrderSchema", () => {
  it("accepts several groups, each with its own mode", () => {
    expect(placeOrderSchema.safeParse(valid()).success).toBe(true);
  });

  it("the purchase modes are exactly the database enum", () => {
    expect([...PURCHASE_MODES]).toEqual(purchaseMode.enumValues);
  });

  it("needs a UUID idempotency key and delivery location, and at least one group with one line", () => {
    expect(fieldsOf(valid({ idempotencyKey: "abc" }))).toEqual([
      "idempotencyKey",
    ]);
    expect(fieldsOf(valid({ deliveryLocationId: "" }))).toEqual([
      "deliveryLocationId",
    ]);
    expect(fieldsOf(valid({ groups: [] }))).toEqual(["groups"]);
    expect(
      fieldsOf(
        valid({
          groups: [{ supplierOrgId: "org-alfa", mode: "direct", lines: [] }],
        }),
      ),
    ).toEqual(["groups.0.lines"]);
  });

  it("refuses an unknown mode, a bad quantity or a negative price", () => {
    const group = (line: object, mode = "platform") => ({
      groups: [{ supplierOrgId: "org-alfa", mode, lines: [line] }],
    });
    const line = {
      productId: productId(1),
      quantity: 1,
      unitPriceCents: 100,
      vatRateBps: 2100,
    };
    expect(fieldsOf({ ...valid(), ...group(line, "invoice") })).toEqual([
      "groups.0.mode",
    ]);
    for (const quantity of [0, 1.5, 100_001]) {
      expect(fieldsOf({ ...valid(), ...group({ ...line, quantity }) })).toEqual(
        ["groups.0.lines.0.quantity"],
      );
    }
    expect(
      fieldsOf({ ...valid(), ...group({ ...line, unitPriceCents: -1 }) }),
    ).toEqual(["groups.0.lines.0.unitPriceCents"]);
  });

  it("a supplier once, a product once", () => {
    const line = {
      productId: productId(1),
      quantity: 1,
      unitPriceCents: 100,
      vatRateBps: 2100,
    };
    expect(
      fieldsOf(
        valid({
          groups: [
            { supplierOrgId: "org-alfa", mode: "platform", lines: [line] },
            {
              supplierOrgId: "org-alfa",
              mode: "direct",
              lines: [{ ...line, productId: productId(2) }],
            },
          ],
        }),
      ),
    ).toEqual(["groups.1.supplierOrgId"]);
    expect(
      fieldsOf(
        valid({
          groups: [
            {
              supplierOrgId: "org-alfa",
              mode: "platform",
              lines: [line, { ...line, quantity: 2 }],
            },
          ],
        }),
      ),
    ).toEqual(["groups.0.lines.1.productId"]);
  });

  it(`at most ${CHECKOUT_MAX_LINES} lines in the whole order, not only per group`, () => {
    const lines = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        productId: productId(from + i),
        quantity: 1,
        unitPriceCents: 1,
        vatRateBps: 2100,
      }));
    const twoGroups = (a: number, b: number) =>
      valid({
        groups: [
          { supplierOrgId: "org-alfa", mode: "platform", lines: lines(0, a) },
          { supplierOrgId: "org-beta", mode: "platform", lines: lines(a, b) },
        ],
      });
    expect(placeOrderSchema.safeParse(twoGroups(100, 100)).success).toBe(true);
    expect(fieldsOf(twoGroups(100, 101))).toEqual(["groups"]);
  });

  it("a line carries the VAT rate shown: required, whole basis points from 0 to 100 % (A2)", () => {
    const [group] = valid().groups;
    const withRate = (vatRateBps: unknown) =>
      valid({
        groups: [
          {
            ...group!,
            lines: [{ ...group!.lines[0]!, vatRateBps } as never],
          },
        ],
      });
    for (const ok of [0, 700, 2100, 10_000]) {
      expect(fieldsOf(withRate(ok))).toEqual([]);
    }
    for (const bad of [undefined, -1, 10_001, 21.5, "2100"]) {
      expect(fieldsOf(withRate(bad))).toEqual(["groups.0.lines.0.vatRateBps"]);
    }
  });

  it("rejects unknown keys at every level (no buyer or price fields from the client)", () => {
    expect(fieldsOf({ ...valid(), buyerOrgId: "org-x" })).toEqual([""]);
    const [group] = valid().groups;
    expect(
      fieldsOf(valid({ groups: [{ ...group!, commissionBps: 0 } as never] })),
    ).toEqual(["groups.0"]);
    expect(
      fieldsOf(
        valid({
          groups: [
            {
              ...group!,
              lines: [{ ...group!.lines[0]!, grossCents: 0 } as never],
            },
          ],
        }),
      ),
    ).toEqual(["groups.0.lines.0"]);
  });
});
