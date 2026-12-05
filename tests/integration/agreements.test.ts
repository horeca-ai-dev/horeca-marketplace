/**
 * Contract services (D8-B4, decision 012 §3) against a real, migrated Postgres with RLS on: every call goes through
 * withTx(actor), so the insert policy, the column grant and the guard trigger of supplier_agreements run as well.
 * The e-mail part runs the real `email.send` processor and reads Mailpit (docker compose: UI and API on 8025).
 *
 *   Buyers:    A (owner, member) · B (owner)
 *   Suppliers: Alfa (owner, member) · Beta (owner) · Sigma (suspended)
 */
import { randomBytes, randomInt } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { AgreementRecord } from "@/lib/schemas/agreement";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  acceptAgreement,
  endAgreement,
  getAgreement,
  getAgreementWith,
  listAgreements,
  rejectAgreement,
  requestAgreement,
} from "@/server/domain/agreements";
import { Conflict } from "@/server/domain/errors";
import { outcomeOf } from "@/server/domain/testing/authz-harness";
import { closeEmail } from "@/server/email/send";
import { stopWebBoss } from "@/server/jobs/boss";
import { processEmailSend } from "@/server/jobs/email-send";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { orgProfiles, supplierAgreements } = schema;
const mailpitApi = `http://${new URL(env.SMTP_URL).hostname}:8025/api/v1`;

const run = randomBytes(4).toString("hex");
const buyerA = `t_agA_${run}`;
const buyerB = `t_agB_${run}`;
const alfa = `t_agAlfa_${run}`;
const beta = `t_agBeta_${run}`;
const sigma = `t_agSigma_${run}`;
const orgIds = [buyerA, buyerB, alfa, beta, sigma];
const NAMES: Record<string, string> = {
  [buyerA]: "Hotel Čaplja d.o.o.",
  [buyerB]: "Kafe Luna d.o.o.",
  [alfa]: "Alfa Đurđevak d.o.o.",
  [beta]: "Beta d.o.o.",
  [sigma]: "Sigma d.o.o.",
};
const emailOf = (org: string) => `${org.toLowerCase()}@example.test`;

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const aOwner = actor(buyerA, "buyer");
const aMember = actor(buyerA, "buyer", "member");
const bOwner = actor(buyerB, "buyer");
const alfaOwner = actor(alfa, "supplier");
const alfaMember = actor(alfa, "supplier", "member");
const betaOwner = actor(beta, "supplier");
const sigmaOwner = actor(sigma, "supplier");
const platform = actor(`t_agP_${run}`, "platform");
const people = [
  aOwner,
  aMember,
  bOwner,
  alfaOwner,
  alfaMember,
  betaOwner,
  sigmaOwner,
];

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);
const mailIds: string[] = [];

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

/** The `email.send` payloads waiting for one contract, as the queue holds them. */
async function jobsFor(agreementId: string) {
  const res = await owner.execute<{ data: Record<string, unknown> }>(
    sql`select data from pgboss.job where name = 'email.send' and data->>'id' = ${agreementId} order by created_on`,
  );
  return res.rows.map((r) => r.data);
}

type Mail = { subject: string; text: string; to: string[] };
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
      Text: string;
      To: { Address: string }[];
    };
    mailIds.push(ID);
    mails.push({
      subject: full.Subject,
      text: full.Text,
      to: full.To.map((t) => t.Address),
    });
  }
  return mails;
}

/** A fresh contract between `buyer` and `supplier` in the given status, written by the owner (no e-mail). */
async function seedAgreement(
  buyer: Actor,
  supplier: Actor,
  status: "requested" | "active",
) {
  const [row] = await owner
    .insert(supplierAgreements)
    .values({
      buyerOrgId: buyer.orgId,
      supplierOrgId: supplier.orgId,
      status,
      requestedByUserId: buyer.userId,
      ...(status === "active"
        ? { decidedByUserId: supplier.userId, decidedAt: new Date() }
        : {}),
    })
    .returning({ id: supplierAgreements.id });
  return row!.id;
}
const deleteAgreements = () =>
  owner
    .delete(supplierAgreements)
    .where(inArray(supplierAgreements.buyerOrgId, orgIds));

beforeAll(async () => {
  const now = new Date();
  await owner.insert(schema.user).values(
    people.map((p) => ({
      id: p.userId,
      name: p.userId,
      email: `${p.userId.toLowerCase()}@example.test`,
    })),
  );
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type:
        id === buyerA || id === buyerB
          ? ("buyer" as const)
          : ("supplier" as const),
      status: id === sigma ? ("suspended" as const) : ("approved" as const),
      legalName: NAMES[id]!,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: emailOf(id),
    })),
  );
});

afterAll(async () => {
  const contracts = await owner
    .select({ id: supplierAgreements.id })
    .from(supplierAgreements)
    .where(inArray(supplierAgreements.buyerOrgId, orgIds));
  if (contracts.length > 0) {
    await owner.execute(
      sql`delete from pgboss.job where name = 'email.send' and data->>'id' in (${sql.join(
        contracts.map((c) => sql`${c.id}`),
        sql`, `,
      )})`,
    );
  }
  await deleteAgreements();
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(
    inArray(
      schema.user.id,
      people.map((p) => p.userId),
    ),
  );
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

// ───────────────────────── the whole lifecycle ─────────────────────────

describe("contracts: request → accept → end → request again → reject", () => {
  let id: string;

  it("a buyer MEMBER asks: `requested`, both names, the note, and one e-mail job naming only the contract", async () => {
    const record = await as(aMember, (tx) =>
      requestAgreement(tx, aMember, {
        supplierOrgId: alfa,
        buyerNote: "  Naručujemo svake sedmice.  ",
      }),
    );
    id = record.id;
    expect(record).toMatchObject({
      buyerOrgId: buyerA,
      buyerName: NAMES[buyerA],
      supplierOrgId: alfa,
      supplierName: NAMES[alfa],
      status: "requested",
      paymentTermDays: null,
      buyerNote: "Naručujemo svake sedmice.",
      supplierNote: null,
      decidedAt: null,
      endedAt: null,
    } satisfies Partial<AgreementRecord>);
    expect(Date.parse(record.requestedAt)).not.toBeNaN();
    expect(await jobsFor(id)).toEqual([
      { template: "agreement-requested", id },
    ]);
    expect(
      await as(aOwner, (tx) => getAgreementWith(tx, aOwner, alfa)),
    ).toEqual({ status: "requested", agreementId: id });
  });

  it("a second request with the same supplier is a Conflict, and enqueues nothing", async () => {
    const error = await failure(
      as(aOwner, (tx) => requestAgreement(tx, aOwner, { supplierOrgId: alfa })),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("AGREEMENT_ALREADY_OPEN");
    const open = await owner
      .select()
      .from(supplierAgreements)
      .where(inArray(supplierAgreements.buyerOrgId, [buyerA]));
    expect(open).toHaveLength(1);
    expect(await jobsFor(id)).toHaveLength(1);
  });

  it("the supplier sees the request in its list WITH the buyer's name (migration 0009)", async () => {
    const page = await as(alfaMember, (tx) =>
      listAgreements(tx, alfaMember, {}),
    );
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      id,
      buyerName: NAMES[buyerA],
      supplierName: NAMES[alfa],
    });
  });

  it("nobody but Alfa decides: another supplier → not found; the buyer and the platform → not their action", async () => {
    expect(
      await outcomeOf(() =>
        as(betaOwner, (tx) =>
          acceptAgreement(tx, betaOwner, { agreementId: id }),
        ),
      ),
    ).toBe("not_found");
    expect(
      await outcomeOf(() =>
        as(betaOwner, (tx) =>
          rejectAgreement(tx, betaOwner, { agreementId: id }),
        ),
      ),
    ).toBe("not_found");
    for (const who of [aOwner, platform]) {
      expect(
        await outcomeOf(() =>
          as(who, (tx) => acceptAgreement(tx, who, { agreementId: id })),
        ),
      ).toBe("not_found");
    }
  });

  it("a supplier MEMBER accepts: `active`, the term and the note, decided by them; the buyer's e-mail is enqueued", async () => {
    const record = await as(alfaMember, (tx) =>
      acceptAgreement(tx, alfaMember, {
        agreementId: id,
        paymentTermDays: 30,
        supplierNote: "Dobro došli.",
      }),
    );
    expect(record).toMatchObject({
      status: "active",
      paymentTermDays: 30,
      supplierNote: "Dobro došli.",
      buyerNote: "Naručujemo svake sedmice.",
      endedAt: null,
    });
    expect(record.decidedAt).not.toBeNull();
    const [row] = await owner
      .select({ decidedBy: supplierAgreements.decidedByUserId })
      .from(supplierAgreements)
      .where(inArray(supplierAgreements.id, [id]));
    expect(row!.decidedBy).toBe(alfaMember.userId);
    expect(await jobsFor(id)).toEqual([
      { template: "agreement-requested", id },
      { template: "agreement-decided", id },
    ]);
    expect(
      await as(aMember, (tx) => getAgreementWith(tx, aMember, alfa)),
    ).toEqual({ status: "active", agreementId: id, paymentTermDays: 30 });
  });

  it("a decided contract cannot be decided again (Conflict), and a requested-only action leaves it as it is", async () => {
    for (const call of [
      (tx: Tx) => acceptAgreement(tx, alfaOwner, { agreementId: id }),
      (tx: Tx) => rejectAgreement(tx, alfaOwner, { agreementId: id }),
    ]) {
      const error = await failure(as(alfaOwner, call));
      expect(error).toBeInstanceOf(Conflict);
      expect((error as Conflict).reason).toBe("AGREEMENT_STATE_INVALID");
    }
    expect(await jobsFor(id)).toHaveLength(2);
  });

  it("ending: members may not (403), another buyer cannot find it (404), the buyer's OWNER ends it — no e-mail", async () => {
    for (const who of [aMember, alfaMember]) {
      expect(
        await outcomeOf(() =>
          as(who, (tx) => endAgreement(tx, who, { agreementId: id })),
        ),
      ).toBe("forbidden");
    }
    for (const who of [bOwner, betaOwner]) {
      expect(
        await outcomeOf(() =>
          as(who, (tx) => endAgreement(tx, who, { agreementId: id })),
        ),
      ).toBe("not_found");
    }
    const record = await as(aOwner, (tx) =>
      endAgreement(tx, aOwner, { agreementId: id }),
    );
    expect(record.status).toBe("ended");
    expect(record.endedAt).not.toBeNull();
    expect(record.paymentTermDays).toBe(30);
    expect(await jobsFor(id)).toHaveLength(2);
    expect(
      await as(aOwner, (tx) => getAgreementWith(tx, aOwner, alfa)),
    ).toEqual({ status: "none" });
    const again = await failure(
      as(aOwner, (tx) => endAgreement(tx, aOwner, { agreementId: id })),
    );
    expect((again as Conflict).reason).toBe("AGREEMENT_STATE_INVALID");
  });

  it("after the end the buyer may ask again; the supplier OWNER rejects with a note; then the buyer may ask once more", async () => {
    const second = await as(aOwner, (tx) =>
      requestAgreement(tx, aOwner, { supplierOrgId: alfa }),
    );
    expect(second.id).not.toBe(id);
    const rejected = await as(alfaOwner, (tx) =>
      rejectAgreement(tx, alfaOwner, {
        agreementId: second.id,
        supplierNote: "Trenutno ne.",
      }),
    );
    expect(rejected).toMatchObject({
      status: "rejected",
      supplierNote: "Trenutno ne.",
      paymentTermDays: null,
    });
    expect(await jobsFor(second.id)).toEqual([
      { template: "agreement-requested", id: second.id },
      { template: "agreement-decided", id: second.id },
    ]);
    const ended = await failure(
      as(aOwner, (tx) => endAgreement(tx, aOwner, { agreementId: second.id })),
    );
    expect((ended as Conflict).reason).toBe("AGREEMENT_STATE_INVALID");

    const third = await as(aOwner, (tx) =>
      requestAgreement(tx, aOwner, { supplierOrgId: alfa }),
    );
    expect(third.status).toBe("requested");
  });
});

// ───────────────────────── single cases ─────────────────────────

describe("contracts: requests that are refused", () => {
  it("a suspended supplier, a buyer's id or an unknown id → not found; nothing is written", async () => {
    for (const supplierOrgId of [sigma, buyerB, `no_such_org_${run}`]) {
      expect(
        await outcomeOf(() =>
          as(bOwner, (tx) => requestAgreement(tx, bOwner, { supplierOrgId })),
        ),
      ).toBe("not_found");
    }
    const rows = await owner
      .select()
      .from(supplierAgreements)
      .where(inArray(supplierAgreements.buyerOrgId, [buyerB]));
    expect(rows).toHaveLength(0);
  });

  it("a supplier or the platform cannot request (not their area → not found)", async () => {
    for (const who of [alfaOwner, platform]) {
      expect(
        await outcomeOf(() =>
          as(who, (tx) => requestAgreement(tx, who, { supplierOrgId: beta })),
        ),
      ).toBe("not_found");
    }
  });

  it("invalid input → validation (unknown key, a note over 500 characters, a bad id, a negative term)", async () => {
    const calls = [
      () =>
        as(bOwner, (tx) =>
          requestAgreement(tx, bOwner, {
            supplierOrgId: beta,
            buyerOrgId: buyerA,
          } as never),
        ),
      () =>
        as(bOwner, (tx) =>
          requestAgreement(tx, bOwner, {
            supplierOrgId: beta,
            buyerNote: "x".repeat(501),
          }),
        ),
      () =>
        as(betaOwner, (tx) =>
          acceptAgreement(tx, betaOwner, { agreementId: "not-a-uuid" }),
        ),
      () =>
        as(betaOwner, (tx) =>
          acceptAgreement(tx, betaOwner, {
            agreementId: "00000000-0000-4000-8000-000000000000",
            paymentTermDays: -1,
          }),
        ),
    ];
    for (const call of calls) expect(await outcomeOf(call)).toBe("validation");
  });

  it("a rolled-back request leaves neither a contract nor an e-mail job", async () => {
    let createdId = "";
    await expect(
      as(bOwner, async (tx) => {
        createdId = (
          await requestAgreement(tx, bOwner, { supplierOrgId: beta })
        ).id;
        throw new Error("forced failure after the request");
      }),
    ).rejects.toThrow("forced failure");
    expect(createdId).not.toBe("");
    const rows = await owner
      .select()
      .from(supplierAgreements)
      .where(inArray(supplierAgreements.id, [createdId]));
    expect(rows).toHaveLength(0);
    expect(await jobsFor(createdId)).toHaveLength(0);
  });

  it("a suspended supplier the buyer had a contract with is still not found (0009 lets the buyer READ its profile)", async () => {
    await owner.insert(supplierAgreements).values({
      buyerOrgId: buyerA,
      supplierOrgId: sigma,
      status: "rejected",
      requestedByUserId: aOwner.userId,
      decidedByUserId: sigmaOwner.userId,
      decidedAt: new Date(),
    });
    const names = await as(aOwner, (tx) =>
      listAgreements(tx, aOwner, { status: "rejected" }),
    );
    expect(
      names.items.find((i) => i.supplierOrgId === sigma)?.supplierName,
    ).toBe(NAMES[sigma]);
    expect(
      await outcomeOf(() =>
        as(aOwner, (tx) =>
          requestAgreement(tx, aOwner, { supplierOrgId: sigma }),
        ),
      ),
    ).toBe("not_found");
  });

  it("two requests at the same moment: the one that loses the race on the unique index gets the same Conflict", async () => {
    // A second connection inserts the competing request and keeps its transaction open: our request does not see
    // it yet (so the check before the insert passes), and its insert waits on the unique index until the other
    // commits — then fails with 23505, which must come back as the 409.
    const rival = await ownerPool.connect();
    try {
      await rival.query("begin");
      await rival.query(
        "insert into supplier_agreements (buyer_org_id, supplier_org_id, requested_by_user_id) values ($1, $2, $3)",
        [buyerB, beta, bOwner.userId],
      );
      const request = as(bOwner, (tx) =>
        requestAgreement(tx, bOwner, { supplierOrgId: beta }),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      // Wait until our insert is really blocked on the rival's row lock.
      for (let i = 0; i < 100; i += 1) {
        const waiting = await owner.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query like 'insert into "supplier_agreements"%'`,
        );
        if (waiting.rows[0]!.n > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      await rival.query("commit");
      const error = await request;
      expect(error).toBeInstanceOf(Conflict);
      expect((error as Conflict).reason).toBe("AGREEMENT_ALREADY_OPEN");
    } finally {
      await rival.query("rollback").catch(() => undefined);
      rival.release();
    }
    const open = await owner
      .select()
      .from(supplierAgreements)
      .where(inArray(supplierAgreements.buyerOrgId, [buyerB]));
    expect(open).toHaveLength(1);
  });
});

describe("contracts: who sees what (listAgreements)", () => {
  beforeAll(async () => {
    await deleteAgreements();
  });

  it("each side lists only its own contracts; the platform lists all; status filter and pages work", async () => {
    const first = await seedAgreement(aOwner, alfaOwner, "active");
    const second = await seedAgreement(aOwner, betaOwner, "requested");
    const third = await seedAgreement(bOwner, betaOwner, "requested");

    const ids = (page: { items: { id: string }[] }) =>
      page.items.map((i) => i.id);
    const a = await as(aMember, (tx) => listAgreements(tx, aMember));
    expect(a.total).toBe(2);
    expect(ids(a)).toEqual([second, first]); // newest request first

    const aRequested = await as(aMember, (tx) =>
      listAgreements(tx, aMember, { status: "requested" }),
    );
    expect(ids(aRequested)).toEqual([second]);

    const pageTwo = await as(aMember, (tx) =>
      listAgreements(tx, aMember, { page: 2, pageSize: 1 }),
    );
    expect(pageTwo).toMatchObject({ total: 2, page: 2, pageSize: 1 });
    expect(ids(pageTwo)).toEqual([first]);

    const b = await as(bOwner, (tx) => listAgreements(tx, bOwner));
    expect(ids(b)).toEqual([third]);

    const betaPage = await as(betaOwner, (tx) => listAgreements(tx, betaOwner));
    expect(new Set(ids(betaPage))).toEqual(new Set([second, third]));
    expect(betaPage.items.map((i) => i.buyerName).sort()).toEqual(
      [NAMES[buyerA], NAMES[buyerB]].sort(),
    );

    const all = await as(platform, (tx) =>
      listAgreements(tx, platform, { pageSize: 100, status: "requested" }),
    );
    expect(ids(all)).toEqual(expect.arrayContaining([second, third]));
  });

  it("a buyer keeps the name of a supplier suspended after the contract was made", async () => {
    await owner
      .update(orgProfiles)
      .set({ status: "suspended" })
      .where(inArray(orgProfiles.organizationId, [alfa]));
    try {
      const page = await as(aOwner, (tx) =>
        listAgreements(tx, aOwner, { status: "active" }),
      );
      expect(page.items[0]?.supplierName).toBe(NAMES[alfa]);
    } finally {
      await owner
        .update(orgProfiles)
        .set({ status: "approved" })
        .where(inArray(orgProfiles.organizationId, [alfa]));
    }
  });

  it("the supplier OWNER can end an active contract too", async () => {
    const id = await seedAgreement(bOwner, alfaOwner, "active");
    const record = await as(alfaOwner, (tx) =>
      endAgreement(tx, alfaOwner, { agreementId: id }),
    );
    expect(record.status).toBe("ended");
  });
});

describe("contracts: one contract (getAgreement)", () => {
  beforeAll(async () => {
    await deleteAgreements();
  });

  it("getAgreement: both parties and the platform read one contract; anyone else gets NotFound", async () => {
    const id = await seedAgreement(aOwner, betaOwner, "active");

    for (const reader of [aMember, betaOwner, platform]) {
      const record = await as(reader, (tx) =>
        getAgreement(tx, reader, { agreementId: id }),
      );
      expect(record).toMatchObject({
        id,
        status: "active",
        buyerName: NAMES[buyerA],
        supplierName: NAMES[beta],
      });
    }
    for (const stranger of [bOwner, alfaOwner]) {
      expect(
        await outcomeOf(() =>
          as(stranger, (tx) => getAgreement(tx, stranger, { agreementId: id })),
        ),
      ).toBe("not_found");
    }
    // A malformed id is NotFound too (the page's 404), not a Validation error.
    expect(
      await outcomeOf(() =>
        as(aOwner, (tx) => getAgreement(tx, aOwner, { agreementId: "nope" })),
      ),
    ).toBe("not_found");
    // A well-formed id that names no contract.
    expect(
      await outcomeOf(() =>
        as(aOwner, (tx) =>
          getAgreement(tx, aOwner, {
            agreementId: "00000000-0000-4000-8000-000000000001",
          }),
        ),
      ),
    ).toBe("not_found");
  });
});

// ───────────────────────── the e-mails ─────────────────────────

describe("contracts: what the e-mail job sends", () => {
  beforeAll(async () => {
    await deleteAgreements();
  });

  it("a request goes to the supplier's contact e-mail, with the buyer's name and note", async () => {
    const record = await as(aOwner, (tx) =>
      requestAgreement(tx, aOwner, {
        supplierOrgId: beta,
        buyerNote: "Rok od 30 dana?",
      }),
    );
    const [job] = await jobsFor(record.id);
    await processEmailSend(
      job as { template: "agreement-requested"; id: string },
    );

    const [mail, ...more] = await mailsTo(emailOf(beta));
    expect(more).toHaveLength(0);
    expect(mail!.subject).toBe(`Novi zahtjev za ugovor: ${NAMES[buyerA]}`);
    expect(mail!.text).toContain("Rok od 30 dana?");
    expect(mail!.text).toContain(
      new URL("/supplier/contracts?status=requested", env.APP_URL).toString(),
    );
  });

  it("a decision goes to the buyer's contact e-mail; a request decided before its job ran sends nothing", async () => {
    const id = await seedAgreement(bOwner, alfaOwner, "requested");
    await as(alfaOwner, (tx) =>
      acceptAgreement(tx, alfaOwner, { agreementId: id, paymentTermDays: 15 }),
    );
    // The request's job comes too late: the contract is no longer a request.
    await processEmailSend({ template: "agreement-requested", id });
    expect(await mailsTo(emailOf(alfa))).toHaveLength(0);

    await processEmailSend({ template: "agreement-decided", id });
    const [mail, ...more] = await mailsTo(emailOf(buyerB));
    expect(more).toHaveLength(0);
    expect(mail!.subject).toBe(
      `Dobavljač ${NAMES[alfa]} je prihvatio Vaš zahtjev za ugovor`,
    );
    expect(mail!.text).toContain("Rok plaćanja: 15 dana");
    expect(mail!.text).toContain(
      new URL("/buyer/contracts", env.APP_URL).toString(),
    );
  });

  it("a decision on a contract that has ended since, a forged decision for a pending request, an unknown id: nothing", async () => {
    const ended = await seedAgreement(aOwner, alfaOwner, "active");
    await as(aOwner, (tx) => endAgreement(tx, aOwner, { agreementId: ended }));
    const pending = await seedAgreement(bOwner, betaOwner, "requested");
    for (const id of [ended, pending, "00000000-0000-4000-8000-000000000000"]) {
      await expect(
        processEmailSend({ template: "agreement-decided", id }),
      ).resolves.toBeUndefined();
    }
    expect(await mailsTo(emailOf(buyerA))).toHaveLength(0);
    expect(
      (await mailsTo(emailOf(buyerB))).filter((m) =>
        m.subject.includes(NAMES[beta]!),
      ),
    ).toHaveLength(0);
  });
});
