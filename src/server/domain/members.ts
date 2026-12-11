/**
 * S7 (S7-B1, ADR 020): the members of the actor's own company and invitations. Contract: `src/lib/schemas/member.ts`.
 *
 * Better Auth's tables (`user`, `member`, `account`, `verification`) have no RLS: this file is what keeps a company to
 * its own members — every query is filtered by `actor.orgId`, never by an organization from the input (rule 3).
 *
 * An invitation (ADR 020) is written like `createSupplier` writes a supplier's owner: in ONE transaction a user without
 * a password, a `member` row (role `member`) in the actor's company, a set-password token in Better Auth's
 * `verification` table (the same kind of row as a password reset, valid SET_PASSWORD_LINK_DAYS), the audit entry and the
 * `member-invite` e-mail job. Accepting = setting the password on Better Auth's reset page; until then the user cannot
 * log in (no credential account).
 */
import { generateId } from "@better-auth/core/utils/id";
import { and, eq, inArray, like, ne } from "drizzle-orm";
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
import { enqueue } from "@/server/jobs/enqueue";
import type { Actor } from "./actor";
import { recordAudit } from "./audit";
import { Conflict, NotFound } from "./errors";
import { isUniqueViolation } from "./organizations";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const DAY_MS = 24 * 60 * 60 * 1000;
const EMAIL_UNIQUE = "user_email_unique";

const emailTaken = () =>
  new Conflict("An account with this e-mail already exists.", {
    reason: "EMAIL_TAKEN",
  });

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
 * e-mail already has an account (one person = one company). The link is answered once to the owner and also e-mailed
 * to the person (the worker reads the token; the job carries only the user id).
 */
export async function inviteMember(
  tx: Tx,
  actor: Actor,
  rawInput: InviteMemberInput,
): Promise<InvitedMember> {
  assertCan(actor, "member.invite");
  const input = parseInput(inviteMemberSchema, rawInput);
  const email = input.email.toLowerCase();
  const now = new Date();

  const [taken] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  if (taken) throw emailTaken();

  // Every column named explicitly — never spread input into an insert (rule 13). Ids from Better Auth's generator.
  const userId = generateId();
  try {
    await tx.insert(user).values({
      id: userId,
      name: input.name,
      email,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    // Someone else took the e-mail between the check and here.
    if (isUniqueViolation(error, EMAIL_UNIQUE)) throw emailTaken();
    throw error;
  }
  await tx.insert(member).values({
    id: generateId(),
    organizationId: actor.orgId,
    userId,
    role: "member",
    createdAt: now,
  });

  // Like Better Auth's own reset tokens (routes/password): 24 random characters.
  const token = generateId(24);
  const expiresAt = new Date(now.getTime() + SET_PASSWORD_LINK_DAYS * DAY_MS);
  await tx.insert(verification).values({
    id: generateId(),
    identifier: `${RESET_IDENTIFIER_PREFIX}${token}`,
    value: userId,
    expiresAt,
    createdAt: now,
    updatedAt: now,
  });

  // Neither the token nor the e-mail address goes into the audit log.
  await recordAudit(tx, actor, {
    action: "member.invite",
    entityType: "user",
    entityId: userId,
    after: { role: "member" },
  });
  await enqueue(tx, "email.send", { template: "member-invite", id: userId });

  return {
    userId,
    setPasswordUrl: passwordResetLink(token),
    setPasswordExpiresAt: expiresAt.toISOString(),
  };
}

/**
 * `member.cancelInvitation` (owner only): withdraws an invitation of the actor's company that is not accepted yet —
 * deletes the user without a password, its membership and its set-password links. Another company's user, an owner
 * or the actor itself → NotFound; a member who has set a password → 409 MEMBER_ALREADY_ACTIVE.
 *
 * The user row is locked first: setting the password inserts a credential `account` that references it, so a
 * concurrent acceptance either finished before (→ 409 here) or waits and then fails on the deleted user.
 */
export async function cancelInvitation(
  tx: Tx,
  actor: Actor,
  rawInput: CancelInvitationInput,
): Promise<void> {
  assertCan(actor, "member.cancelInvitation");
  const input = parseInput(cancelInvitationSchema, rawInput);

  const [invited] = await tx
    .select({ memberId: member.id })
    .from(member)
    .where(
      and(
        eq(member.userId, input.userId),
        eq(member.organizationId, actor.orgId),
        eq(member.role, "member"),
        ne(member.userId, actor.userId),
      ),
    );
  if (!invited) throw new NotFound();
  // A user of one company only (ADR 020): anything else was not made by an invitation — not ours to delete.
  const [elsewhere] = await tx
    .select({ id: member.id })
    .from(member)
    .where(
      and(eq(member.userId, input.userId), ne(member.id, invited.memberId)),
    );
  if (elsewhere) throw new NotFound();

  await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, input.userId))
    .for("update");
  const [password] = await tx
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, input.userId),
        eq(account.providerId, "credential"),
      ),
    );
  if (password) {
    throw new Conflict("This member has already set a password.", {
      reason: "MEMBER_ALREADY_ACTIVE",
    });
  }

  await tx
    .delete(verification)
    .where(
      and(
        eq(verification.value, input.userId),
        like(verification.identifier, `${RESET_IDENTIFIER_PREFIX}%`),
      ),
    );
  await tx.delete(member).where(eq(member.id, invited.memberId));
  await tx.delete(user).where(eq(user.id, input.userId));
  await recordAudit(tx, actor, {
    action: "member.cancelInvitation",
    entityType: "user",
    entityId: input.userId,
  });
}
