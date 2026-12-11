/**
 * S7-B1 — the owner invites a colleague (`inviteMember`) and withdraws an invitation (`cancelInvitation`), ADR 020,
 * against a real Postgres (the app login) and Mailpit: the user without a password + the membership + the set-password
 * token in one transaction, the e-mail, Better Auth's reset page → the colleague's first sign-in into the company.
 * Needs `docker compose -f docker-compose.dev.yml up -d` for Mailpit (like create-supplier.test.ts).
 *
 *   Hotel (buyer): owner + an active member · Cafe (buyer): owner
 * The tests run in order: later ones use the invitations of earlier ones.
 */
import { randomBytes, randomInt } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import {
  SET_PASSWORD_LINK_DAYS,
  type InvitedMember,
} from "@/lib/schemas/member";
import { getAuth } from "@/server/auth/auth";
import { passwordResetLink } from "@/server/auth/reset-link";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, Forbidden, NotFound } from "@/server/domain/errors";
import {
  cancelInvitation,
  inviteMember,
  listMembers,
} from "@/server/domain/members";
import { closeEmail } from "@/server/email/send";
import { stopWebBoss } from "@/server/jobs/boss";
import { processEmailSend } from "@/server/jobs/email-send";

const {
  user,
  session,
  account,
  verification,
  member,
  organization,
  orgProfiles,
  auditLog,
} = schema;

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });

const mailpitApi = `http://${new URL(env.SMTP_URL).hostname}:8025/api/v1`;
const ORIGIN = env.APP_URL;
const FIRST_PASSWORD = "First-password-456!";
const RESET_PREFIX = "reset-password:";
const DAY_MS = 24 * 60 * 60 * 1000;

const run = randomBytes(4).toString("hex");
const hotel = `t_mbHotel_${run}`;
const cafe = `t_mbCafe_${run}`;
const actor = (
  orgId: string,
  role: Actor["role"],
  label = role as string,
): Actor => ({
  userId: `u_mb_${label}_${orgId}`,
  orgId,
  orgType: "buyer",
  role,
});
const hotelOwner = actor(hotel, "owner");
const hotelMember = actor(hotel, "member");
const cafeOwner = actor(cafe, "owner");
const fixedUsers = [hotelOwner, hotelMember, cafeOwner];
const userIds: string[] = fixedUsers.map((a) => a.userId);
const mailIds: string[] = [];
const HOTEL_NAME = "Hotel Čaplja d.o.o.";

const email = (label: string) => `mb-${label}-${run}@example.test`;
const invite = (a: Actor, name: string, address: string) =>
  withTx(a, (tx) => inviteMember(tx, a, { name, email: address }));
const cancel = (a: Actor, userId: string) =>
  withTx(a, (tx) => cancelInvitation(tx, a, { userId }));
const members = (a: Actor) => withTx(a, (tx) => listMembers(tx, a));

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

const http = (path: string, body: unknown) =>
  getAuth().handler(
    new Request(new URL(`/api/auth${path}`, env.BETTER_AUTH_URL), {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify(body),
    }),
  );
const signIn = (address: string, password: string) =>
  http("/sign-in/email", { email: address, password });

async function tokensOf(userId: string) {
  const rows = await owner
    .select({
      identifier: verification.identifier,
      expiresAt: verification.expiresAt,
    })
    .from(verification)
    .where(eq(verification.value, userId));
  return rows
    .filter((r) => r.identifier.startsWith(RESET_PREFIX))
    .map((r) => ({
      token: r.identifier.slice(RESET_PREFIX.length),
      expiresAt: r.expiresAt,
    }));
}

async function emailJobs(userId: string) {
  const res = await owner.execute<{ data: Record<string, unknown> }>(
    sql`select data from pgboss.job where name = 'email.send' and data->>'id' = ${userId}`,
  );
  return res.rows.map((r) => r.data);
}

type Mail = { subject: string; text: string };
async function mailsTo(address: string): Promise<Mail[]> {
  const res = await fetch(
    `${mailpitApi}/search?query=${encodeURIComponent(`to:"${address}"`)}`,
  );
  const found = (await res.json()) as { messages: { ID: string }[] };
  const mails: Mail[] = [];
  for (const { ID } of found.messages) {
    const full = (await (
      await fetch(`${mailpitApi}/message/${ID}`)
    ).json()) as { Subject: string; Text: string };
    mailIds.push(ID);
    mails.push({ subject: full.Subject, text: full.Text });
  }
  return mails;
}

beforeAll(async () => {
  const now = new Date();
  await owner.insert(user).values(
    fixedUsers.map((a) => ({
      id: a.userId,
      name: a.userId,
      email: `${a.userId}@example.test`.toLowerCase(),
    })),
  );
  await owner
    .insert(organization)
    .values(
      [hotel, cafe].map((id) => ({ id, name: id, slug: id, createdAt: now })),
    );
  await owner.insert(member).values(
    fixedUsers.map((a) => ({
      id: `m_${a.userId}`.slice(0, 64),
      organizationId: a.orgId,
      userId: a.userId,
      role: a.role,
      createdAt: now,
    })),
  );
  await owner.insert(orgProfiles).values(
    [hotel, cafe].map((id) => ({
      organizationId: id,
      type: "buyer" as const,
      status: "approved" as const,
      legalName: id === hotel ? HOTEL_NAME : `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Budva",
      postalCode: "85310",
      contactEmail: `${id}@example.test`,
    })),
  );
});

afterAll(async () => {
  const ids = sql.join(
    userIds.map((id) => sql`${id}`),
    sql`, `,
  );
  await owner.execute(
    sql`delete from pgboss.job where name = 'email.send' and data->>'id' in (${ids})`,
  );
  await owner.delete(auditLog).where(inArray(auditLog.actorUserId, userIds));
  await owner.execute(
    sql`update session set active_organization_id = null where active_organization_id in (${hotel}, ${cafe})`,
  );
  await owner.delete(verification).where(inArray(verification.value, userIds));
  await owner.delete(session).where(inArray(session.userId, userIds));
  await owner.delete(account).where(inArray(account.userId, userIds));
  await owner
    .delete(member)
    .where(inArray(member.organizationId, [hotel, cafe]));
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, [hotel, cafe]));
  await owner
    .delete(organization)
    .where(inArray(organization.id, [hotel, cafe]));
  await owner.delete(user).where(inArray(user.id, userIds));
  if (mailIds.length > 0) {
    await fetch(`${mailpitApi}/messages`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ IDs: [...new Set(mailIds)] }),
    });
  }
  closeEmail();
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

describe("inviteMember", () => {
  const address = email("jelena");
  let invited: InvitedMember;

  beforeAll(async () => {
    // Typed in mixed case: stored in lower case, like createSupplier.
    invited = await invite(hotelOwner, "Jelena Đukić", address.toUpperCase());
    userIds.push(invited.userId);
  });

  it("writes a user without a password and a `member` of the owner's company", async () => {
    const [row] = await owner
      .select()
      .from(user)
      .where(eq(user.id, invited.userId));
    expect(row).toMatchObject({
      name: "Jelena Đukić",
      email: address,
      emailVerified: false,
    });
    expect(
      await owner
        .select()
        .from(account)
        .where(eq(account.userId, invited.userId)),
    ).toEqual([]);
    expect(
      await owner
        .select({ org: member.organizationId, role: member.role })
        .from(member)
        .where(eq(member.userId, invited.userId)),
    ).toEqual([{ org: hotel, role: "member" }]);
  });

  it("answers the set-password link once: one token, valid 7 days", async () => {
    const tokens = await tokensOf(invited.userId);
    expect(tokens).toHaveLength(1);
    const [{ token, expiresAt }] = tokens as [
      { token: string; expiresAt: Date },
    ];
    expect(token).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(invited.setPasswordUrl).toBe(passwordResetLink(token));
    expect(invited.setPasswordExpiresAt).toBe(expiresAt.toISOString());
    const days = (expiresAt.getTime() - Date.now()) / DAY_MS;
    expect(days).toBeGreaterThan(SET_PASSWORD_LINK_DAYS - 0.01);
    expect(days).toBeLessThanOrEqual(SET_PASSWORD_LINK_DAYS);
  });

  it("every member sees the invitation as `invited`", async () => {
    const seen = (await members(hotelMember)).find(
      (m) => m.userId === invited.userId,
    );
    expect(seen).toMatchObject({
      name: "Jelena Đukić",
      email: address,
      role: "member",
      state: "invited",
      linkExpiresAt: invited.setPasswordExpiresAt,
      isYou: false,
    });
  });

  it("is audited as the owner, without the e-mail or the token", async () => {
    const rows = await owner
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, invited.userId));
    expect(rows).toEqual([
      expect.objectContaining({
        action: "member.invite",
        entityType: "user",
        actorUserId: hotelOwner.userId,
        actorOrgId: hotel,
        after: { role: "member" },
      }),
    ]);
    const logged = JSON.stringify(rows);
    expect(logged).not.toContain(address);
    expect(logged).not.toContain((await tokensOf(invited.userId))[0]!.token);
  });

  it("enqueues the e-mail with the user id only; the worker mails the same link", async () => {
    expect(await emailJobs(invited.userId)).toEqual([
      { template: "member-invite", id: invited.userId },
    ]);
    expect(await mailsTo(address)).toHaveLength(0);

    await processEmailSend({ template: "member-invite", id: invited.userId });
    const mails = await mailsTo(address);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe(
      `Pozivnica za tim firme ${HOTEL_NAME} na HoReCa Marketplace-u`,
    );
    expect(mails[0]!.text).toContain("Zdravo, Jelena Đukić,");
    expect(mails[0]!.text).toContain(invited.setPasswordUrl);
  });

  it("the link sets the first password; the colleague signs in into the company and is active", async () => {
    expect((await signIn(address, FIRST_PASSWORD)).status).not.toBe(200);
    const page = await getAuth().handler(new Request(invited.setPasswordUrl));
    expect(page.status).toBe(302);
    const location = new URL(page.headers.get("location")!, ORIGIN);
    expect(location.pathname).toBe("/nova-lozinka");
    const token = location.searchParams.get("token")!;
    expect(
      (await http("/reset-password", { newPassword: FIRST_PASSWORD, token }))
        .status,
    ).toBe(200);

    expect((await signIn(address, FIRST_PASSWORD)).status).toBe(200);
    const [started] = await owner
      .select()
      .from(session)
      .where(eq(session.userId, invited.userId));
    expect(started!.activeOrganizationId).toBe(hotel);
    const seen = (await members(hotelOwner)).find(
      (m) => m.userId === invited.userId,
    );
    expect(seen).toMatchObject({ state: "active", linkExpiresAt: null });
  });

  it("an active member cannot be cancelled (409 MEMBER_ALREADY_ACTIVE)", async () => {
    const error = await failure(cancel(hotelOwner, invited.userId));
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("MEMBER_ALREADY_ACTIVE");
  });

  it("an e-mail that already has an account (any case) → 409 EMAIL_TAKEN, nothing written", async () => {
    const error = await failure(
      invite(hotelOwner, "Neko", `${cafeOwner.userId}@EXAMPLE.test`),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("EMAIL_TAKEN");
    expect((await members(hotelOwner)).map((m) => m.name)).not.toContain(
      "Neko",
    );
  });

  it("only the owner invites: a member → Forbidden, nothing written", async () => {
    expect(
      await failure(invite(hotelMember, "Neko Drugi", email("drugi"))),
    ).toBeInstanceOf(Forbidden);
    expect(
      await owner
        .select()
        .from(user)
        .where(eq(user.email, email("drugi"))),
    ).toEqual([]);
  });
});

describe("cancelInvitation", () => {
  const address = email("marko");
  let invited: InvitedMember;

  beforeAll(async () => {
    invited = await invite(hotelOwner, "Marko Perović", address);
    userIds.push(invited.userId);
  });

  it("a member → Forbidden; another company's owner, the owner itself or another owner → NotFound", async () => {
    expect(await failure(cancel(hotelMember, invited.userId))).toBeInstanceOf(
      Forbidden,
    );
    expect(await failure(cancel(cafeOwner, invited.userId))).toBeInstanceOf(
      NotFound,
    );
    expect(await failure(cancel(hotelOwner, hotelOwner.userId))).toBeInstanceOf(
      NotFound,
    );
    expect(await failure(cancel(hotelOwner, cafeOwner.userId))).toBeInstanceOf(
      NotFound,
    );
    expect(await tokensOf(invited.userId)).toHaveLength(1);
  });

  it("deletes the user, the membership and the link, and is audited; the link no longer works", async () => {
    await cancel(hotelOwner, invited.userId);
    expect(
      await owner.select().from(user).where(eq(user.id, invited.userId)),
    ).toEqual([]);
    expect(
      await owner
        .select()
        .from(member)
        .where(eq(member.userId, invited.userId)),
    ).toEqual([]);
    expect(await tokensOf(invited.userId)).toEqual([]);
    expect(
      (await members(hotelOwner)).some((m) => m.userId === invited.userId),
    ).toBe(false);
    const [entry] = await owner
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "member.cancelInvitation"),
          eq(auditLog.entityId, invited.userId),
        ),
      );
    expect(entry).toMatchObject({ actorUserId: hotelOwner.userId });

    const page = await getAuth().handler(new Request(invited.setPasswordUrl));
    const location = new URL(page.headers.get("location")!, ORIGIN);
    expect(location.searchParams.get("error")).toBe("INVALID_TOKEN");
  });

  it("the e-mail job of a cancelled invitation sends nothing; the address can be invited again", async () => {
    await processEmailSend({ template: "member-invite", id: invited.userId });
    expect(await mailsTo(address)).toHaveLength(0);
    const again = await invite(hotelOwner, "Marko Perović", address);
    userIds.push(again.userId);
    expect(again.userId).not.toBe(invited.userId);
  });

  it("a second cancel of the same invitation → NotFound", async () => {
    expect(await failure(cancel(hotelOwner, invited.userId))).toBeInstanceOf(
      NotFound,
    );
  });
});
