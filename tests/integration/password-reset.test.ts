/**
 * Password reset by e-mail (D6-B3), the whole way: Better Auth's request endpoint → our `sendResetPassword`
 * (which only enqueues) → the `email.send` processor → a real message in Mailpit → the link → the new password.
 * Needs `docker compose -f docker-compose.dev.yml up -d` for Mailpit (UI and API on 8025); Postgres comes from
 * Testcontainers. Nothing is mocked.
 *
 * The first describe is ONE flow (each test uses what the one before it produced); the second one is independent cases.
 */
import { randomBytes } from "node:crypto";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { getAuth } from "@/server/auth/auth";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { ensureDemoUser } from "@/server/db/seed/demo";
import { closeEmail } from "@/server/email/send";
import { stopWebBoss } from "@/server/jobs/boss";
import { passwordResetLink } from "@/server/auth/reset-link";
import { processEmailSend } from "@/server/jobs/email-send";

const { user, session, account, verification } = schema;

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });

const mailpitApi = `http://${new URL(env.SMTP_URL).hostname}:8025/api/v1`;
const ORIGIN = env.APP_URL;
const OLD_PASSWORD = "Old-password-123!";
const NEW_PASSWORD = "New-password-456!";
const RESET_PREFIX = "reset-password:";

const run = randomBytes(4).toString("hex");
const emailOf = (label: string) => `reset-${label}-${run}@example.test`;
const userIds: string[] = [];
const mailIds: string[] = [];

// ───────────────────────── helpers ─────────────────────────

const http = (path: string, body: unknown) =>
  getAuth().handler(
    new Request(new URL(`/api/auth${path}`, env.BETTER_AUTH_URL), {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify(body),
    }),
  );
const requestReset = (email: string) =>
  http("/request-password-reset", { email, redirectTo: "/reset-password" });
const signIn = (email: string, password: string) =>
  http("/sign-in/email", { email, password });

async function createUser(label: string, name = `Reset ${label}`) {
  const email = emailOf(label);
  const { id } = await ensureDemoUser(owner, { email, name }, OLD_PASSWORD);
  userIds.push(id);
  return { id, email };
}

async function resetTokens(userId: string) {
  const rows = await owner
    .select({ identifier: verification.identifier })
    .from(verification)
    .where(
      and(
        eq(verification.value, userId),
        like(verification.identifier, `${RESET_PREFIX}%`),
      ),
    )
    .orderBy(verification.createdAt);
  return rows.map((r) => r.identifier.slice(RESET_PREFIX.length));
}

/** The `email.send` payloads waiting for a user, as the queue holds them. */
async function queuedJobs(userId: string) {
  const res = await owner.execute<{ data: Record<string, unknown> }>(
    sql`select data from pgboss.job where name = 'email.send' and data->>'id' = ${userId} order by created_on`,
  );
  return res.rows.map((r) => r.data);
}
const allResetJobs = async () =>
  (
    await owner.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job where name = 'email.send' and data->>'template' = 'password-reset'`,
    )
  ).rows[0]!.n;
const allResetTokens = async () =>
  (
    await owner.execute<{ n: number }>(
      sql`select count(*)::int as n from verification where identifier like ${`${RESET_PREFIX}%`}`,
    )
  ).rows[0]!.n;
const sessionCount = async (userId: string) =>
  (await owner.select().from(session).where(eq(session.userId, userId))).length;

type Mail = { id: string; subject: string; html: string; text: string };
async function mailsTo(address: string): Promise<Mail[]> {
  const res = await fetch(
    `${mailpitApi}/search?query=${encodeURIComponent(`to:"${address}"`)}`,
  );
  const found = (await res.json()) as { messages: { ID: string }[] };
  const mails: Mail[] = [];
  for (const { ID } of found.messages) {
    const full = (await (
      await fetch(`${mailpitApi}/message/${ID}`)
    ).json()) as {
      Subject: string;
      HTML: string;
      Text: string;
    };
    mailIds.push(ID);
    mails.push({
      id: ID,
      subject: full.Subject,
      html: full.HTML,
      text: full.Text,
    });
  }
  return mails;
}

const linkIn = (mail: Mail) =>
  /https?:\/\/\S+\/reset-password\/\S+/.exec(mail.text)?.[0];

// ───────────────────────── fixtures ─────────────────────────

afterAll(async () => {
  if (userIds.length > 0) {
    await owner.execute(
      sql`delete from pgboss.job where name = 'email.send' and data->>'id' in (${sql.join(
        userIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
    await owner
      .delete(verification)
      .where(inArray(verification.value, userIds));
    await owner.delete(session).where(inArray(session.userId, userIds));
    await owner.delete(account).where(inArray(account.userId, userIds));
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

// ───────────────────────── the whole flow ─────────────────────────

describe("password reset: from the request to the new password", () => {
  let userId: string;
  let email: string;
  let token: string;
  let answer: { status: number; body: unknown };
  let mail: Mail;

  beforeAll(async () => {
    ({ id: userId, email } = await createUser("flow", "Čedo Đurović"));
    // The user is logged in somewhere (two sessions): a reset must end both.
    expect((await signIn(email, OLD_PASSWORD)).status).toBe(200);
    expect((await signIn(email, OLD_PASSWORD)).status).toBe(200);
    expect(await sessionCount(userId)).toBe(2);
  });

  it("the web request only enqueues: no mail yet, one job with the user id and nothing else", async () => {
    const res = await requestReset(email);
    answer = { status: res.status, body: await res.json() };
    expect(answer.status).toBe(200);

    const tokens = await resetTokens(userId);
    expect(tokens).toHaveLength(1);
    token = tokens[0]!;
    expect(token).toMatch(/^[A-Za-z0-9]{24}$/);

    const jobs = await queuedJobs(userId);
    expect(jobs).toEqual([{ template: "password-reset", id: userId }]);
    // Rule 11: neither the token nor the address travels through the queue.
    const payload = JSON.stringify(jobs);
    expect(payload).not.toContain(token);
    expect(payload).not.toContain(email);

    expect(await mailsTo(email)).toHaveLength(0); // the web app has not sent anything
  });

  it("the worker's processor sends a Montenegrin mail whose link is the one Better Auth uses", async () => {
    const [job] = await queuedJobs(userId);
    await processEmailSend(job as { template: "password-reset"; id: string });

    const mails = await mailsTo(email);
    expect(mails).toHaveLength(1);
    mail = mails[0]!;
    expect(mail.subject).toBe("Postavite novu lozinku");
    expect(mail.html).toContain("Zdravo, Čedo Đurović,");
    expect(linkIn(mail)).toBe(passwordResetLink(token));
    expect(mail.html).toContain(token);
  });

  it("the link in the mail leads to our reset page with the token", async () => {
    const res = await getAuth().handler(new Request(linkIn(mail)!));
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("location")!, ORIGIN);
    expect(location.pathname).toBe("/reset-password");
    expect(location.searchParams.get("token")).toBe(token);
    expect(location.searchParams.get("error")).toBeNull();
  });

  it("the new password works, the old one does not, and every old session is gone", async () => {
    expect(await sessionCount(userId)).toBe(2);

    const res = await http("/reset-password", {
      newPassword: NEW_PASSWORD,
      token,
    });
    expect(res.status).toBe(200);

    expect(await sessionCount(userId)).toBe(0); // revokeSessionsOnPasswordReset
    expect((await signIn(email, OLD_PASSWORD)).status).not.toBe(200);
    expect((await signIn(email, NEW_PASSWORD)).status).toBe(200);
  });

  it("the token is used up: the link no longer works and a repeated job sends nothing", async () => {
    expect(await resetTokens(userId)).toEqual([]);
    const second = await http("/reset-password", {
      newPassword: "Third-password-789!",
      token,
    });
    expect(second.status).not.toBe(200);

    await processEmailSend({ template: "password-reset", id: userId });
    expect(await mailsTo(email)).toHaveLength(1); // still only the first mail
  });

  it("an unknown address gets the very same answer — and no job, no token", async () => {
    const jobsBefore = await allResetJobs();
    const tokensBefore = await allResetTokens();

    const res = await requestReset(emailOf("nobody"));

    expect({ status: res.status, body: await res.json() }).toEqual(answer);
    expect(await allResetJobs()).toBe(jobsBefore);
    expect(await allResetTokens()).toBe(tokensBefore);
    expect(await mailsTo(emailOf("nobody"))).toHaveLength(0);
  });
});

// ───────────────────────── single cases ─────────────────────────

describe("password reset: what the processor does with a job", () => {
  it("two requests: the mail carries the newest token", async () => {
    const { id, email } = await createUser("two");
    await requestReset(email);
    await requestReset(email);
    const tokens = await resetTokens(id);
    expect(tokens).toHaveLength(2);

    await processEmailSend({ template: "password-reset", id });

    const [mail] = await mailsTo(email);
    expect(linkIn(mail!)).toBe(passwordResetLink(tokens[1]!));
    expect(mail!.text).not.toContain(tokens[0]!);
  });

  it("an expired token sends nothing", async () => {
    const { id, email } = await createUser("expired");
    await requestReset(email);
    await owner
      .update(verification)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(verification.value, id));

    await processEmailSend({ template: "password-reset", id });

    expect(await mailsTo(email)).toHaveLength(0);
  });

  it("a user who never asked for a reset gets nothing, even when a job names them (forged payload)", async () => {
    const { id, email } = await createUser("forged");

    await processEmailSend({ template: "password-reset", id });

    expect(await mailsTo(email)).toHaveLength(0);
  });

  it("an unknown user id ends quietly", async () => {
    await expect(
      processEmailSend({ template: "password-reset", id: "no-such-user" }),
    ).resolves.toBeUndefined();
  });

  it("a template that is not built yet is not sent and does not fail the job", async () => {
    await expect(
      processEmailSend({ template: "order-confirmation", id: "whatever" }),
    ).resolves.toBeUndefined();
  });
});
