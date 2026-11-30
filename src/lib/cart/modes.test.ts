import { describe, expect, it } from "vitest";
import {
  DIRECT_PARAM,
  directParamAfter,
  modeOfGroup,
  readDirectChoice,
} from "./modes";

const active = (supplierOrgId: string) => ({
  supplierOrgId,
  agreement: { status: "active" as const },
});
const without = (supplierOrgId: string, status: "none" | "requested") => ({
  supplierOrgId,
  agreement: { status },
});

describe("readDirectChoice", () => {
  it("is null when the parameter is not there: nothing chosen yet", () => {
    expect(readDirectChoice(null)).toBeNull();
    expect(readDirectChoice(undefined)).toBeNull();
    expect(readDirectChoice(new URLSearchParams("").get(DIRECT_PARAM))).toBe(
      null,
    );
  });

  it("is an empty choice when the parameter is there but empty: every group by card", () => {
    expect(readDirectChoice("")).toEqual(new Set());
    expect(
      readDirectChoice(new URLSearchParams("direct=").get(DIRECT_PARAM)),
    ).toEqual(new Set());
  });

  it("reads a comma-separated list, ignoring blanks", () => {
    expect(readDirectChoice("a, b,,c ,")).toEqual(new Set(["a", "b", "c"]));
  });
});

describe("modeOfGroup", () => {
  it("defaults to direct under an active contract, else card", () => {
    expect(modeOfGroup(active("a"), null)).toBe("direct");
    expect(modeOfGroup(without("b", "none"), null)).toBe("platform");
    expect(modeOfGroup(without("c", "requested"), null)).toBe("platform");
  });

  it("follows the URL for a group with an active contract", () => {
    expect(modeOfGroup(active("a"), new Set(["a"]))).toBe("direct");
    expect(modeOfGroup(active("a"), new Set(["x"]))).toBe("platform");
    expect(modeOfGroup(active("a"), new Set())).toBe("platform");
  });

  it("never gives direct without an active contract, even when the URL names the group", () => {
    expect(modeOfGroup(without("b", "none"), new Set(["b"]))).toBe("platform");
    expect(modeOfGroup(without("c", "requested"), new Set(["c"]))).toBe(
      "platform",
    );
  });
});

describe("directParamAfter", () => {
  const activeIds = ["a", "b"];

  it("from the defaults: choosing card for one group keeps the other direct", () => {
    expect(directParamAfter(activeIds, null, "a", "platform")).toBe("b");
  });

  it("from the defaults: choosing direct again changes nothing but makes the choice explicit", () => {
    expect(directParamAfter(activeIds, null, "a", "direct")).toBe("a,b");
  });

  it("writes an empty value when every group is by card", () => {
    expect(directParamAfter(activeIds, new Set(["a"]), "a", "platform")).toBe(
      "",
    );
  });

  it("adds a group back, in the cart's order", () => {
    expect(directParamAfter(activeIds, new Set(["b"]), "a", "direct")).toBe(
      "a,b",
    );
  });

  it("drops ids that are not a group with an active contract (stale, unknown)", () => {
    expect(
      directParamAfter(activeIds, new Set(["gone", "b", "x"]), "a", "direct"),
    ).toBe("a,b");
    // A group without an active contract cannot be written as direct at all.
    expect(directParamAfter(activeIds, new Set(["b"]), "z", "direct")).toBe(
      "b",
    );
  });

  it("round-trips through the URL", () => {
    const value = directParamAfter(activeIds, null, "b", "platform");
    const choice = readDirectChoice(
      new URLSearchParams({ [DIRECT_PARAM]: value }).get(DIRECT_PARAM),
    );
    expect(modeOfGroup(active("a"), choice)).toBe("direct");
    expect(modeOfGroup(active("b"), choice)).toBe("platform");
  });
});
