# 020 — Member invitations through our domain (S7)

Date 11.12.2026 · Author @MarkoBojich with Claude · **Status: accepted** · S7-B1 (issue 357) · Decided by Marko (11.12)

## Context
S7 (`TASKS.md` → "Only if time"): the owner of a company invites colleagues, who then work in the same company account.
TASKS said "Better Auth invitations through the e-mail pipeline". `src/server/auth/auth.ts` refuses every
`/organization/*` endpoint except reading and switching (an allowlist), and users cannot create organizations. Better
Auth's invitation flow (`invite-member` → `accept-invitation`) needs the invited person to **have an account and be
logged in** with the invited e-mail. Here an account comes to exist only together with a **new company** (buyer
registration) or as the owner of a supplier the admin creates — so a new colleague could not accept without first
creating a company of their own.

## Decision
- **Invitations go through our domain**, the same way `createSupplier` (D16-B0) creates a supplier's owner:
  `inviteMember` writes, in one transaction, a user **without a password**, a `member` row in the actor's company
  (role `member`) and a set-password token in Better Auth's `verification` table (valid 7 days, the same kind of row
  as a password reset), records an audit entry and enqueues a `member-invite` e-mail (`email.send`, Mailpit). The
  link is also answered once to the owner.
- **Accepting = setting the password** on Better Auth's existing reset page (it creates the credential account); then
  the person logs in and is in the company. No accept page of our own.
- **Only the owner** invites and cancels (`member.invite`, `member.cancelInvitation`: Bo, So, Po); every member sees the
  list (`member.list`). The state is derived, not stored: `active` (has a password), `invited` (link valid), `expired`.
- **Cancel** deletes the user without a password, its membership and its link; an active member → 409
  `MEMBER_ALREADY_ACTIVE`.
- **One person = one company:** an e-mail that has an account already → 409 `EMAIL_TAKEN`.
- **No migration:** Better Auth's tables exist; they have no RLS, so the services filter by `actor.orgId` (as
  `createSupplier` and registration do). Better Auth's own `invitation` table stays unused.

## Alternatives rejected (and why)
- **Better Auth's invitation endpoints**: the invited person needs an account first (see Context); opening the
  endpoints would also mean a second authorization system (its roles) next to `policy.can`, and its
  `sendInvitationEmail` callback sends inside the request instead of through our job.
- **Our own `invitations` table + an accept page** that creates the user on accept: a migration, RLS, a new public
  page and password hashing at accept time — more code than reusing the reset page, for the same result.
- **Removing active members** and **inviting an existing account into a second company**: not needed for the demo;
  README → Known limitations.

## Consequences
- Contract for Bogdan's S7-A1: `src/lib/schemas/member.ts`, `src/server/domain/members.ts`,
  `src/server/actions/members.ts`. The S7-A1 accept-invitation page is not needed (the reset page does it).
- `permission-matrix.md` §2 → Account & organization: `member.list`, `member.invite`, `member.cancelInvitation`;
  `member.remove` stays a not-built stretch row.
- A user without a password cannot log in (Better Auth has no credential account for it), so an unaccepted invitation
  gives no access.
