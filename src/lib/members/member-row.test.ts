import { describe, expect, it } from "vitest";
import type { MemberView } from "@/lib/schemas/member";
import { toMemberRow } from "./member-row";

const member = (over: Partial<MemberView>): MemberView => ({
  userId: "user-1",
  name: "Ana Anić",
  email: "ana@firma.me",
  role: "member",
  state: "invited",
  addedAt: "2026-12-11T09:00:00.000Z",
  linkExpiresAt: "2026-12-18T09:00:00.000Z",
  isYou: false,
  ...over,
});

describe("toMemberRow", () => {
  it("formats the link's last day in Montenegro's time zone", () => {
    expect(toMemberRow(member({}), true).linkExpires).toBe("18.12.2026");
    expect(
      toMemberRow(member({ linkExpiresAt: "2026-12-18T23:30:00.000Z" }), true)
        .linkExpires,
    ).toBe("19.12.2026");
  });

  it("shows no link date for an active member, or when no link is left", () => {
    expect(
      toMemberRow(member({ state: "active", linkExpiresAt: null }), true)
        .linkExpires,
    ).toBeNull();
    expect(
      toMemberRow(member({ state: "expired", linkExpiresAt: null }), true)
        .linkExpires,
    ).toBeNull();
  });

  it("lets the owner cancel an invited or expired row only", () => {
    expect(toMemberRow(member({ state: "invited" }), true).canCancel).toBe(
      true,
    );
    expect(toMemberRow(member({ state: "expired" }), true).canCancel).toBe(
      true,
    );
    expect(
      toMemberRow(member({ state: "active", linkExpiresAt: null }), true)
        .canCancel,
    ).toBe(false);
  });

  it("never lets a member cancel, and nobody its own row", () => {
    expect(toMemberRow(member({}), false).canCancel).toBe(false);
    expect(toMemberRow(member({ isYou: true }), true).canCancel).toBe(false);
  });

  it("keeps what the table shows as it is", () => {
    expect(toMemberRow(member({ role: "owner", isYou: true }), true)).toEqual({
      userId: "user-1",
      name: "Ana Anić",
      email: "ana@firma.me",
      role: "owner",
      state: "invited",
      isYou: true,
      linkExpires: "18.12.2026",
      canCancel: false,
    });
  });
});
