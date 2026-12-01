import { describe, expect, it } from "vitest";
import { checkoutChanges } from "./changes";
import { contractGroup, group, line, view } from "./fixture";

describe("checkoutChanges", () => {
  it("is empty when nothing differs", () => {
    const same = () => view([contractGroup("a"), group("b")]);
    expect(checkoutChanges(same(), same())).toEqual([]);
  });

  it("lists a changed price and a changed quantity with the old and the new value", () => {
    const before = view([
      group("a", { lines: [line("p1"), line("p2", { quantity: 2 })] }),
    ]);
    const after = view([
      group("a", {
        lines: [
          line("p1", { unitPriceCents: 1100 }),
          line("p2", { quantity: 4 }),
        ],
      }),
    ]);
    expect(checkoutChanges(before, after)).toEqual([
      {
        supplierOrgId: "a",
        supplierName: "Dobavljač a",
        gone: false,
        availability: null,
        directLost: false,
        lines: [
          {
            kind: "price",
            name: "Proizvod p1",
            oldCents: 1000,
            newCents: 1100,
          },
          {
            kind: "quantity",
            name: "Proizvod p2",
            oldQuantity: 2,
            newQuantity: 4,
          },
        ],
      },
    ]);
  });

  it("lists a line that went away and a line that is new", () => {
    const before = view([group("a", { lines: [line("p1"), line("p2")] })]);
    const after = view([group("a", { lines: [line("p2"), line("p3")] })]);
    expect(checkoutChanges(before, after)[0]!.lines).toEqual([
      { kind: "added", name: "Proizvod p3" },
      { kind: "removed", name: "Proizvod p1" },
    ]);
  });

  it("says when a group can no longer be ordered — but not when it already could not", () => {
    const before = view([
      group("a"),
      group("b"),
      group("c", { availability: "unknown" }),
    ]);
    const after = view([
      group("a", { availability: "unknown" }),
      group("b", { availability: "out_of_stock" }),
      group("c", { availability: "unknown" }),
    ]);
    expect(
      checkoutChanges(before, after).map((c) => [
        c.supplierOrgId,
        c.availability,
      ]),
    ).toEqual([
      ["a", "unknown"],
      ["b", "out_of_stock"],
    ]);
  });

  it("says when direct mode is no longer possible", () => {
    const changes = checkoutChanges(
      view([contractGroup("a")]),
      view([group("a")]),
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]!.directLost).toBe(true);
  });

  it("lists a group that left the cart, and a new group's lines as added", () => {
    const changes = checkoutChanges(view([group("a")]), view([group("b")]));
    expect(changes).toEqual([
      {
        supplierOrgId: "b",
        supplierName: "Dobavljač b",
        gone: false,
        availability: null,
        directLost: false,
        lines: [{ kind: "added", name: "Proizvod b-1" }],
      },
      {
        supplierOrgId: "a",
        supplierName: "Dobavljač a",
        gone: true,
        availability: null,
        directLost: false,
        lines: [],
      },
    ]);
  });
});
