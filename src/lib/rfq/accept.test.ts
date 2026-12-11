import { describe, expect, it } from "vitest";
import { acceptOptions, afterAccept, initialAcceptMode } from "./accept";

const ORDER_ID = "00000000-0000-4000-8000-000000000001";

describe("acceptOptions", () => {
  it("always lists card first, then direct", () => {
    expect(acceptOptions(["direct", "platform"])).toEqual([
      { mode: "platform", available: true },
      { mode: "direct", available: true },
    ]);
  });

  it("keeps direct visible but unavailable without a contract", () => {
    expect(acceptOptions(["platform"])).toEqual([
      { mode: "platform", available: true },
      { mode: "direct", available: false },
    ]);
  });

  it("offers nothing when the quote cannot be accepted", () => {
    expect(acceptOptions([]).every((option) => !option.available)).toBe(true);
  });
});

describe("initialAcceptMode", () => {
  it("is direct under a contract, as in the cart", () => {
    expect(initialAcceptMode(["direct", "platform"])).toBe("direct");
    expect(initialAcceptMode(["platform", "direct"])).toBe("direct");
  });

  it("is card without a contract", () => {
    expect(initialAcceptMode(["platform"])).toBe("platform");
  });

  it("is nothing when no mode is offered", () => {
    expect(initialAcceptMode([])).toBeNull();
  });
});

describe("afterAccept", () => {
  it("goes to the gateway for a card order", () => {
    expect(
      afterAccept({
        id: ORDER_ID,
        platformGrossCents: 756_250,
        paymentRedirectUrl: "http://127.0.0.1:4010/gateway/pay/1",
      }),
    ).toEqual({ kind: "pay", url: "http://127.0.0.1:4010/gateway/pay/1" });
  });

  it("goes to the order's page when the card payment could not start", () => {
    expect(
      afterAccept({
        id: ORDER_ID,
        platformGrossCents: 756_250,
        paymentRedirectUrl: null,
      }),
    ).toEqual({
      kind: "order",
      href: `/kupac/porudzbine/${ORDER_ID}/potvrda`,
    });
  });

  it("stays on the RFQ for a direct order: nothing is paid here", () => {
    expect(
      afterAccept({
        id: ORDER_ID,
        platformGrossCents: 0,
        paymentRedirectUrl: null,
      }),
    ).toEqual({ kind: "stay" });
  });
});
