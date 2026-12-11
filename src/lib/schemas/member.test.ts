import { describe, expect, it } from "vitest";
import { cancelInvitationSchema, inviteMemberSchema } from "./member";

describe("inviteMemberSchema", () => {
  it("accepts a name and an e-mail, trims the name", () => {
    expect(
      inviteMemberSchema.parse({ name: "  Ana Ana ", email: "ana@hotel.me" }),
    ).toEqual({ name: "Ana Ana", email: "ana@hotel.me" });
  });

  it("refuses a short name, a malformed e-mail, a role or an organization in the input", () => {
    for (const bad of [
      { name: "A", email: "ana@hotel.me" },
      { name: "Ana", email: "ana" },
      { name: "Ana", email: "ana@hotel.me", role: "owner" },
      { name: "Ana", email: "ana@hotel.me", organizationId: "org-x" },
    ]) {
      expect(
        inviteMemberSchema.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });
});

describe("cancelInvitationSchema", () => {
  it("takes a user id only", () => {
    expect(cancelInvitationSchema.safeParse({ userId: "" }).success).toBe(
      false,
    );
    expect(cancelInvitationSchema.safeParse({ userId: "u1" }).success).toBe(
      true,
    );
  });
});
