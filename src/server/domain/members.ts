/**
 * S7 (S7-B1, ADR 020): the members of the actor's own company and invitations. Contract: `src/lib/schemas/member.ts`.
 *
 * Better Auth's tables (`user`, `member`, `account`, `verification`) have no RLS: this file is what keeps a company to
 * its own members — every query is filtered by `actor.orgId`, never by an organization from the input (rule 3).
 *
 * PART 1 = STUBS WITH THE FINAL SIGNATURES (issue 357), so the members page (S7-A1) can be built now:
 *   - `listMembers` is already real;
 *   - `inviteMember` makes the real checks (owner only, the e-mail has no account yet) and answers a link that does
 *     NOT work yet — nothing is written, no e-mail goes out;
 *   - `cancelInvitation` answers NotFound.
 * Part 2: the user without a password + `member` + the set-password token in ONE transaction (like `createSupplier`),
 * the audit entry and the `member-invite` e-mail job; the cancellation.
 */
import { generateId } from "@better-auth/core/utils/id";
import { and, eq, inArray, like } from "drizzle-orm";
import {
  type CancelInvitationInput,
  type InviteMemberInput,
  type InvitedMember,
  type MemberRole,
  type MemberState,
  type MemberView,
  SET_PASSWORD_LINK_DAYS,
  cancelInvitationSchema,
  inviteMemberSchema,
} from "@/lib/schemas/member";
import {
  passwordResetLink,
  RESET_IDENTIFIER_PREFIX,
} from "@/server/auth/reset-link";
import { account, member, user, verification } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { Conflict, NotFound } from "./errors";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a member stands: a password = `active`; else the set-password link decides. */
export function memberState(
  hasPassword: boolean,
  linkExpiresAt: Date | null,
  now: Date,
): MemberState {
  if (hasPassword) return "active";
  return linkExpiresAt !== null && linkExpiresAt > now ? "invited" : "expired";
}

/** `member.list`: every member of the actor's company — owners first, then by name. */
export async function listMembers(tx: Tx, actor: Actor): Promise<MemberView[]> {
  assertCan(actor, "member.list");
  const rows = await tx
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      role: member.role,
      addedAt: member.createdAt,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, actor.orgId));
  const ids = rows.map((r) => r.userId);
  if (ids.length === 0) return [];

  // A password = a credential account (Better Auth creates it when the password is first set).
  const withPassword = new Set(
    (
      await tx
        .select({ userId: account.userId })
        .from(account)
        .where(
          and(
            inArray(account.userId, ids),
            eq(account.providerId, "credential"),
          ),
        )
    ).map((r) => r.userId),
  );
  // The latest set-password link of each user without a password (`value` = the user id).
  const links = new Map<string, Date>();
  for (const link of await tx
    .select({ userId: verification.value, expiresAt: verification.expiresAt })
    .from(verification)
    .where(
      and(
        inArray(verification.value, ids),
        like(verification.identifier, `${RESET_IDENTIFIER_PREFIX}%`),
      ),
    )) {
    const seen = links.get(link.userId);
    if (seen === undefined || link.expiresAt > seen) {
      links.set(link.userId, link.expiresAt);
    }
  }

  const now = new Date();
  return rows
    .map((r): MemberView => {
      const hasPassword = withPassword.has(r.userId);
      const linkExpiresAt = hasPassword ? null : (links.get(r.userId) ?? null);
      return {
        userId: r.userId,
        name: r.name,
        email: r.email,
        role: r.role === "owner" ? "owner" : ("member" satisfies MemberRole),
        state: memberState(hasPassword, linkExpiresAt, now),
        addedAt: r.addedAt.toISOString(),
        linkExpiresAt: linkExpiresAt?.toISOString() ?? null,
        isYou: r.userId === actor.userId,
      };
    })
    .sort(
      (a, b) =>
        Number(b.role === "owner") - Number(a.role === "owner") ||
        a.name.localeCompare(b.name, "sr-Latn") ||
        a.userId.localeCompare(b.userId),
    );
}

/**
 * `member.invite` (owner only): invites a person into the actor's company as a `member`. 409 EMAIL_TAKEN when the
 * e-mail already has an account (one person = one company). STUB (part 1): checks, then answers a link that does not
 * work yet; nothing is written.
 */
export async function inviteMember(
  tx: Tx,
  actor: Actor,
  rawInput: InviteMemberInput,
): Promise<InvitedMember> {
  assertCan(actor, "member.invite");
  const input = parseInput(inviteMemberSchema, rawInput);
  const [taken] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, input.email.toLowerCase()));
  if (taken) {
    throw new Conflict("An account with this e-mail already exists.", {
      reason: "EMAIL_TAKEN",
    });
  }
  return {
    userId: generateId(),
    setPasswordUrl: passwordResetLink("not-stored-yet"),
    setPasswordExpiresAt: new Date(
      Date.now() + SET_PASSWORD_LINK_DAYS * DAY_MS,
    ).toISOString(),
  };
}

/**
 * `member.cancelInvitation` (owner only): withdraws an invitation of the actor's company that is not accepted yet.
 * Another company's user, or the owner itself → NotFound; an `active` member → 409 MEMBER_ALREADY_ACTIVE. STUB
 * (part 1): NotFound.
 */
export async function cancelInvitation(
  tx: Tx,
  actor: Actor,
  rawInput: CancelInvitationInput,
): Promise<void> {
  assertCan(actor, "member.cancelInvitation");
  parseInput(cancelInvitationSchema, rawInput);
  throw new NotFound();
}
