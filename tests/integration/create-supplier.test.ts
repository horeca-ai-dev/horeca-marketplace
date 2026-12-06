/**
 * D16-B0 — the platform admin creates a supplier (`createSupplier`, decision 012 §8), against a real Postgres (RLS on,
 * the app login, the org_profiles guard trigger) and Mailpit: every row in one transaction, no session for anybody,
 * the set-password link → the e-mail → Better Auth's reset → the owner's first sign-in in the new company.
 * Needs `docker compose -f docker-compose.dev.yml up -d` for Mailpit (like password-reset.test.ts).
 */
import { randomBytes, randomInt } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { SET_PASSWORD_LINK_DAYS } from "@/lib/schemas/supplier";
import { getAuth } from "@/server/auth/auth";
import { passwordResetLink } from "@/server/auth/reset-link";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { ensureDemoUser } from "@/server/db/seed/demo";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";
import { createSupplier } from "@/server/domain/suppliers";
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
  supplierProfiles,
  auditLog,
} = schema;

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });

const mailpitApi = `http://${new URL(env.SMTP_URL).hostname}:8025/api/v1`;
const ORIGIN = env.APP_URL;
const ADMIN_PASSWORD = "Admin-password-123!";
const FIRST_PASSWORD = "First-password-456!";
const RESET_PREFIX = "reset-password:";
const DAY_MS = 24 * 60 * 60 * 1000;
// A valid Montenegrin IBAN (mod-97), as typed with spaces and lower case.
const IBAN_TYPED = "me25 5050 0001 2345 6789 51";
const IBAN_STORED = "ME25505000012345678951";

const run = randomBytes(4).toString("hex");
const userIds: string[] = [];
const orgIds: string[] = [];
const mailIds: string[] = [];

let admin: Actor;
const buyer: Actor = {
  userId: `u_cs_b_${run}`,
  orgId: `t_cs_b_${run}`,
  orgType: "buyer",
  role: "owner",
};
const supplier: Actor = {
  userId: `u_cs_s_${run}`,
  orgId: `t_cs_s_${run}`,
  orgType: "supplier",
  role: "owner",
};

const taxId = () => String(randomInt(10_000_000, 99_999_999));
const input = (label: string, overrides: Record<string, unknown> = {}) => ({
  company: {
    legalName: `Primorka ${label} d.o.o.`,
    taxId: taxId(),
    addressLine: "Obala 5",
    city: "Bar",
    postalCode: "85000",
    contactEmail: `firma-${label}-${run}@example.test`,
  },
  owner: {
    name: `Vlasnik ${label}`,
    email: `owner-${label}-${run}@example.test`,
  },
  ...overrides,
});

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

async function create(a: Actor, raw: unknown) {
  const created = await as(a, (tx) => createSupplier(tx, a, raw));
  orgIds.push(created.organizationId);
  return created;
}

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
const signIn = (email: string, password: string) =>
  http("/sign-in/email", { email, password });

const sessionsOf = (userId: string) =>
  owner.select().from(session).where(eq(session.userId, userId));

async function userByEmail(email: string) {
  const [row] = await owner.select().from(user).where(eq(user.email, email));
  if (row) userIds.push(row.id);
  return row;
}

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
  const created = await ensureDemoUser(
    owner,
    { email: `admin-${run}@example.test`, name: "Admin" },
    ADMIN_PASSWORD,
  );
  userIds.push(created.id);
  admin = {
    userId: created.id,
    orgId: `t_cs_p_${run}`,
    orgType: "platform",
    role: "member",
  };
});

afterAll(async () => {
  if (userIds.length > 0) {
    await owner.execute(
      sql`delete from pgboss.job where name = 'email.send' and data->>'id' in (${sql.join(
        userIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
    await owner.delete(auditLog).where(inArray(auditLog.actorUserId, userIds));
  }
  if (orgIds.length > 0) {
    await owner.execute(
      sql`update session set active_organization_id = null where active_organization_id in (${sql.join(
        orgIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
    await owner
      .delete(supplierProfiles)
      .where(inArray(supplierProfiles.organizationId, orgIds));
    await owner
      .delete(orgProfiles)
      .where(inArray(orgProfiles.organizationId, orgIds));
    await owner.delete(member).where(inArray(member.organizationId, orgIds));
    await owner.delete(organization).where(inArray(organization.id, orgIds));
  }
  if (userIds.length > 0) {
    await owner
      .delete(verification)
      .where(inArray(verification.value, userIds));
    await owner.delete(session).where(inArray(session.userId, userIds));
    await owner.delete(account).where(inArray(account.userId, userIds));
    await owner.delete(member).where(inArray(member.userId, userIds));
    await owner.delete(user).where(inArray(user.id, userIds));
  }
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

describe("createSupplier: one transaction, no session", () => {
  const data = input("main", {
    owner: { name: "Čedomir Đurović", email: `Owner-Main-${run}@Example.test` },
    iban: IBAN_TYPED,
  });
  const email = `owner-main-${run}@example.test`;
  let created: Awaited<ReturnType<typeof create>>;
  let ownerId: string;
  let adminSessionsBefore: number;

  beforeAll(async () => {
    // The admin is logged in: creating a supplier must not touch that.
    expect(
      (await signIn(`admin-${run}@example.test`, ADMIN_PASSWORD)).status,
    ).toBe(200);
    adminSessionsBefore = (await sessionsOf(admin.userId)).length;
    created = await create(admin, data);
    ownerId = (await userByEmail(email))!.id;
  });

  it("creates the owner (e-mail in lower case, no password) and an approved supplier company it owns", async () => {
    const [owner_] = await owner
      .select()
      .from(user)
      .where(eq(user.id, ownerId));
    expect(owner_).toMatchObject({
      name: "Čedomir Đurović",
      email,
      emailVerified: false,
    });
    expect(
      await owner.select().from(account).where(eq(account.userId, ownerId)),
    ).toEqual([]);

    const [org] = await owner
      .select()
      .from(organization)
      .where(eq(organization.id, created.organizationId));
    expect(org).toMatchObject({ name: data.company.legalName });
    expect(org!.slug).toBe(`supplier-${created.organizationId.toLowerCase()}`);

    expect(
      await owner
        .select({ userId: member.userId, role: member.role })
        .from(member)
        .where(eq(member.organizationId, created.organizationId)),
    ).toEqual([{ userId: ownerId, role: "owner" }]);

    const [profile] = await owner
      .select()
      .from(orgProfiles)
      .where(eq(orgProfiles.organizationId, created.organizationId));
    expect(profile).toMatchObject({
      type: "supplier",
      status: "approved",
      legalName: data.company.legalName,
      taxId: data.company.taxId,
      contactEmail: data.company.contactEmail,
    });
    const [bank] = await owner
      .select()
      .from(supplierProfiles)
      .where(eq(supplierProfiles.organizationId, created.organizationId));
    expect(bank).toMatchObject({
      iban: IBAN_STORED,
      commissionOverrideBps: null,
    });
  });

  it("starts no session: the admin's sessions are unchanged, the owner has none", async () => {
    expect((await sessionsOf(admin.userId)).length).toBe(adminSessionsBefore);
    expect(await sessionsOf(ownerId)).toEqual([]);
  });

  it("answers the set-password link once: one token for the owner, valid 7 days", async () => {
    const tokens = await tokensOf(ownerId);
    expect(tokens).toHaveLength(1);
    const [{ token, expiresAt }] = tokens as [
      { token: string; expiresAt: Date },
    ];
    expect(token).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(created.setPasswordUrl).toBe(passwordResetLink(token));
    expect(created.setPasswordExpiresAt).toBe(expiresAt.toISOString());
    const days = (expiresAt.getTime() - Date.now()) / DAY_MS;
    expect(days).toBeGreaterThan(SET_PASSWORD_LINK_DAYS - 0.01);
    expect(days).toBeLessThanOrEqual(SET_PASSWORD_LINK_DAYS);
  });

  it("is audited as the admin, without the token or the IBAN", async () => {
    const rows = await owner
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, created.organizationId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "supplier.create",
      entityType: "organization",
      actorUserId: admin.userId,
      actorOrgType: "platform",
      after: {
        legalName: data.company.legalName,
        taxId: data.company.taxId,
        ownerUserId: ownerId,
        ibanGiven: true,
      },
    });
    const logged = JSON.stringify(rows[0]);
    expect(logged).not.toContain(IBAN_STORED);
    expect(logged).not.toContain(
      created.setPasswordUrl.split("/").pop()!.split("?")[0]!,
    );
  });

  it("enqueues the invitation with the owner's id only; the worker mails the same link", async () => {
    expect(await emailJobs(ownerId)).toEqual([
      { template: "supplier-invite", id: ownerId },
    ]);
    expect(await mailsTo(email)).toHaveLength(0);

    await processEmailSend({ template: "supplier-invite", id: ownerId });
    const mails = await mailsTo(email);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe(
      "Vaš nalog dobavljača na HoReCa Marketplace-u",
    );
    expect(mails[0]!.text).toContain("Zdravo, Čedomir Đurović,");
    expect(mails[0]!.text).toContain(data.company.legalName);
    expect(mails[0]!.text).toContain(created.setPasswordUrl);
  });

  it("the link sets the first password; the owner then signs in, into the new company", async () => {
    const page = await getAuth().handler(new Request(created.setPasswordUrl));
    expect(page.status).toBe(302);
    const location = new URL(page.headers.get("location")!, ORIGIN);
    expect(location.pathname).toBe("/reset-password");
    const token = location.searchParams.get("token")!;

    expect((await signIn(email, FIRST_PASSWORD)).status).not.toBe(200);
    expect(
      (await http("/reset-password", { newPassword: FIRST_PASSWORD, token }))
        .status,
    ).toBe(200);
    expect(await tokensOf(ownerId)).toEqual([]); // used up

    expect((await signIn(email, FIRST_PASSWORD)).status).toBe(200);
    const [started] = await sessionsOf(ownerId);
    expect(started!.activeOrganizationId).toBe(created.organizationId);
  });

  it("a used link sends nothing more: a repeated job finds no token", async () => {
    const before = (await mailsTo(email)).length;
    await processEmailSend({ template: "supplier-invite", id: ownerId });
    expect(await mailsTo(email)).toHaveLength(before);
  });
});

describe("createSupplier: refusals leave nothing behind", () => {
  it("an e-mail that already has an account (any case) → 409 EMAIL_TAKEN", async () => {
    const data = input("dupmail", {
      owner: { name: "Neko", email: `ADMIN-${run}@example.test` },
    });
    const error = await failure(create(admin, data));
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("EMAIL_TAKEN");
    expect(
      await owner
        .select()
        .from(orgProfiles)
        .where(eq(orgProfiles.taxId, data.company.taxId)),
    ).toEqual([]);
  });

  it("a supplier tax ID already used → 409 TAX_ID_TAKEN, and the new owner's user is rolled back too", async () => {
    const first = input("tax1");
    await create(admin, first);
    const second = input("tax2", {
      company: { ...input("tax2").company, taxId: first.company.taxId },
    });
    const error = await failure(create(admin, second));
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("TAX_ID_TAKEN");
    expect(await userByEmail(second.owner.email)).toBeUndefined();
    expect(
      await owner
        .select()
        .from(organization)
        .where(eq(organization.name, second.company.legalName)),
    ).toEqual([]);
  });

  it("an invalid IBAN or an unknown field → Validation, nothing written", async () => {
    const badIban = input("iban", { iban: "ME00 0000 0000 0000 0000 00" });
    expect(await failure(create(admin, badIban))).toBeInstanceOf(Validation);
    expect(await userByEmail(badIban.owner.email)).toBeUndefined();

    const extra = input("extra", { status: "pending" });
    expect(await failure(create(admin, extra))).toBeInstanceOf(Validation);
  });

  it("a buyer or a supplier → not found, before anything is read or written", async () => {
    for (const actor of [buyer, supplier]) {
      const data = input(`not-${actor.orgType}`);
      expect(await failure(create(actor, data))).toBeInstanceOf(NotFound);
      expect(await userByEmail(data.owner.email)).toBeUndefined();
    }
  });
});
