import { describe, expect, it } from "vitest";
import { memberState } from "./members";

describe("memberState", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  it("a password makes an active member, whatever the link says", () => {
    expect(memberState(true, null, now)).toBe("active");
    expect(memberState(true, new Date("2026-12-01T00:00:00Z"), now)).toBe(
      "active",
    );
  });

  it("without a password: invited while the link is valid, expired after (or without a link)", () => {
    expect(memberState(false, new Date("2026-12-18T12:00:00Z"), now)).toBe(
      "invited",
    );
    expect(memberState(false, now, now)).toBe("expired");
    expect(memberState(false, null, now)).toBe("expired");
  });
});
