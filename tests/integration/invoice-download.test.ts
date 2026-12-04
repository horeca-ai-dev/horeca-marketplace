/**
 * The pro-forma download (D13-B1 part 2, with its D13-B2 test "a supplier cannot download → 404") against a real
 * Postgres with RLS on and the dev S3: `handleInvoiceDownload` (the route minus the session).
 *
 * Inserted directly as the owner, with the fixture's snapshots (src/server/invoices/fixture.ts):
 *   buyer A  order RENDERED: pro-forma with its PDF in storage (+ a newer `superseded` version that must be ignored)
 *            order PENDING:  pro-forma, not rendered yet
 *            order DIRECT:   no pro-forma (no card part)
 *   buyer B  — (only reads)
 */
import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import type { Actor } from "@/server/domain/actor";
import { NotFound } from "@/server/domain/errors";
import {
  handleInvoiceDownload,
  RENDER_RETRY_AFTER_S,
} from "@/server/http/invoice-download";
import { fixtureInvoice } from "@/server/invoices/fixture";
import { storage } from "@/server/storage";
import { invoiceKey } from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { orders, proformaInvoices } = schema;

const run = randomBytes(4).toString("hex");
const buyerA = `t_idA_${run}`;
const buyerB = `t_idB_${run}`;
const supplier = `t_idS_${run}`;
const orgIds = [buyerA, buyerB, supplier];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const aMember = actor(buyerA, "buyer", "member");
const bOwner = actor(buyerB, "buyer");
const supplierOwner = actor(supplier, "supplier");
const platform = actor(`t_idP_${run}`, "platform");
const placer = actor(buyerA, "buyer");

const order = {
  rendered: randomUUID(),
  pending: randomUUID(),
  direct: randomUUID(),
};
const invoice = {
  rendered: randomUUID(),
  pending: randomUUID(),
  superseded: randomUUID(),
};
const NUMBER = `PF-2026-D${run}`;
const FAKE_PDF = Buffer.from(`%PDF-1.7 download ${run}\n`);

const renderJobs = async (invoiceId: string) => {
  const res = await owner.execute<{ n: number }>(
    sql`select count(*)::int as n from pgboss.job where name = 'invoice.render' and data->>'invoiceId' = ${invoiceId} and state = 'created'`,
  );
  return res.rows[0]!.n;
};

beforeAll(async () => {
  const fixture = fixtureInvoice();
  await owner.insert(schema.user).values({
    id: placer.userId,
    name: placer.userId,
    email: `${placer.userId.toLowerCase()}@example.test`,
  });
  await owner.insert(schema.organization).values(
    orgIds.map((org) => ({
      id: org,
      name: org,
      slug: org,
      createdAt: new Date(),
    })),
  );
  await owner.insert(orders).values(
    Object.values(order).map((id) => ({
      id,
      number: `ORD-2026-D${run}-${id.slice(0, 4)}`,
      buyerOrgId: buyerA,
      placedByUserId: placer.userId,
      idempotencyKey: randomUUID(),
      requestHash: "test",
      buyerSnapshot: fixture.buyerSnapshot,
      deliverySnapshot: fixture.buyerSnapshot,
      netCents: fixture.netCents,
      vatCents: fixture.vatCents,
      grossCents: fixture.grossCents,
    })),
  );
  await storage.put(invoiceKey(order.rendered), FAKE_PDF, {
    contentType: "application/pdf",
  });
  await owner.insert(proformaInvoices).values([
    {
      ...fixture,
      id: invoice.rendered,
      orderId: order.rendered,
      buyerOrgId: buyerA,
      number: NUMBER,
      storageKey: invoiceKey(order.rendered),
      pdfGeneratedAt: new Date(),
    },
    {
      // Never written by the app (012: no re-issue), but the query must take the current `issued` one.
      ...fixture,
      id: invoice.superseded,
      orderId: order.rendered,
      buyerOrgId: buyerA,
      version: 2,
      status: "superseded" as const,
      number: `${NUMBER}S`,
      storageKey: invoiceKey(order.rendered),
    },
    {
      ...fixture,
      id: invoice.pending,
      orderId: order.pending,
      buyerOrgId: buyerA,
      number: `${NUMBER}P`,
    },
  ]);
});

afterAll(async () => {
  try {
    await owner.execute(
      sql`delete from pgboss.job where name = 'invoice.render' and data->>'invoiceId' in (${invoice.rendered}, ${invoice.pending}, ${invoice.superseded})`,
    );
    await storage.delete(invoiceKey(order.rendered)).catch(() => undefined);
    await owner
      .delete(proformaInvoices)
      .where(inArray(proformaInvoices.id, Object.values(invoice)));
    await owner.delete(orders).where(inArray(orders.id, Object.values(order)));
    await owner
      .delete(schema.organization)
      .where(inArray(schema.organization.id, orgIds));
    await owner.delete(schema.user).where(eq(schema.user.id, placer.userId));
  } finally {
    await ownerPool.end();
    await closeDb();
  }
});

describe("handleInvoiceDownload", () => {
  it("the buyer (a member) gets its PDF inline, named after the pro-forma, never cached", async () => {
    const res = await handleInvoiceDownload(aMember, order.rendered);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(FAKE_PDF);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Length")).toBe(String(FAKE_PDF.length));
    expect(res.headers.get("Content-Disposition")).toMatch(
      new RegExp(`^inline; filename="Predracun-${NUMBER}\\.pdf"`),
    );
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("the platform gets any order's PDF", async () => {
    const res = await handleInvoiceDownload(platform, order.rendered);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(FAKE_PDF);
  });

  it("D13-B2: a supplier, another buyer, a malformed or unknown id → NotFound (404), and no job is enqueued", async () => {
    for (const [who, id] of [
      [supplierOwner, order.rendered],
      [bOwner, order.rendered],
      [bOwner, order.pending],
      [aMember, "nope"],
      [aMember, randomUUID()],
    ] as const) {
      await expect(handleInvoiceDownload(who, id)).rejects.toBeInstanceOf(
        NotFound,
      );
    }
    expect(await renderJobs(invoice.pending)).toBe(0);
  });

  it("an order without a card part has no pro-forma → NotFound", async () => {
    await expect(
      handleInvoiceDownload(aMember, order.direct),
    ).rejects.toBeInstanceOf(NotFound);
  });

  it("not rendered yet → 503 with Retry-After, and the render job is enqueued (again on every click: the job is idempotent)", async () => {
    const res = await handleInvoiceDownload(aMember, order.pending);
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe(String(RENDER_RETRY_AFTER_S));
    expect(res.headers.get("Content-Type")).toBe("application/problem+json");
    expect(await res.json()).toMatchObject({
      status: 503,
      code: "INVOICE_NOT_READY",
    });
    expect(await renderJobs(invoice.pending)).toBe(1);

    await handleInvoiceDownload(aMember, order.pending);
    expect(await renderJobs(invoice.pending)).toBe(2);
  });

  it("a recorded file that is gone from storage → 503 and rendered again", async () => {
    await storage.delete(invoiceKey(order.rendered));
    const res = await handleInvoiceDownload(platform, order.rendered);
    expect(res.status).toBe(503);
    expect(await renderJobs(invoice.rendered)).toBe(1);
  });
});
