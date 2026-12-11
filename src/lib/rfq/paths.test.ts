import { describe, expect, it } from "vitest";
import { buyerOrderHref, rfqHref } from "./paths";

const ID = "00000000-0000-4000-8000-000000000001";

describe("rfqHref", () => {
  it("is the RFQ's own page in each area", () => {
    expect(rfqHref("buyer", ID)).toBe(`/kupac/zahtjevi/${ID}`);
    expect(rfqHref("supplier", ID)).toBe(`/dobavljac/zahtjevi/${ID}`);
  });

  it("escapes an id that is not one", () => {
    expect(rfqHref("buyer", "a/b?c")).toBe("/kupac/zahtjevi/a%2Fb%3Fc");
  });
});

describe("buyerOrderHref", () => {
  it("opens the order's panel in the buyer's order list", () => {
    expect(buyerOrderHref(ID)).toBe(`/kupac/porudzbine?open=${ID}`);
  });
});
