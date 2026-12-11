/**
 * The members page (S7-A1, ADR 020) — its addresses and what one table row shows. Pure (no React, no server code).
 *
 * The page lives under the company area: no entry of its own in the navigation, a link on the company page instead.
 */
import { formatDate } from "@/lib/format";
import type { MemberRole, MemberState, MemberView } from "@/lib/schemas/member";

export const COMPANY_PATH = {
  buyer: "/kupac/firma",
  supplier: "/dobavljac/firma",
} as const;

export const MEMBERS_PATH = {
  buyer: "/kupac/firma/clanovi",
  supplier: "/dobavljac/firma/clanovi",
} as const;

export type MembersArea = keyof typeof MEMBERS_PATH;

/** A row as the table shows it: the date already formatted, and whether the viewer may cancel it. */
export type MemberRow = {
  userId: string;
  name: string;
  email: string;
  role: MemberRole;
  state: MemberState;
  isYou: boolean;
  /** "18.12.2026" — until when the set-password link is (or was) valid; null for an active member. */
  linkExpires: string | null;
  /** The owner may cancel an invitation that is not accepted yet — never an active member, never itself. */
  canCancel: boolean;
};

/** `canManage` = the viewer is the owner (policy.can "member.invite", decided by the page). */
export function toMemberRow(member: MemberView, canManage: boolean): MemberRow {
  return {
    userId: member.userId,
    name: member.name,
    email: member.email,
    role: member.role,
    state: member.state,
    isYou: member.isYou,
    linkExpires:
      member.state === "active" || member.linkExpiresAt === null
        ? null
        : formatDate(new Date(member.linkExpiresAt)),
    canCancel: canManage && member.state !== "active" && !member.isYou,
  };
}
