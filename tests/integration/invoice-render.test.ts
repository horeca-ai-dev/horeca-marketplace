/**
 * The `invoice.render` processor (D13-B1, with its D13-B2 test "a re-run job is a no-op") against a real Postgres and
 * the dev S3 (Garage). Chromium is replaced by a recording fake: these tests are about what the job reads, stores and
 * records; the real PDF is checked by hand on the dev stack (`pnpm worker:dev`) and on staging.
 *
 * Invoices are inserted directly as the owner, with the fixture's snapshots (src/server/invoices/fixture.ts):
 *   good    a valid pro-forma
 *   broken  the same, but the issuer snapshot has no IBAN (a setting that was wrong at checkout)
 */
import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { fixtureInvoice } from "@/server/invoices/fixture";
import { processInvoiceRender } from "@/server/jobs/invoice-render";
import { storage } from "@/server/storage";
import { invoiceKey } from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { orders, proformaInvoices } = schema;

const run = randomBytes(4).toString("hex");
const buyer = `t_ivB_${run}`;
const placer = `u_${buyer}`;
const order = { good: randomUUID(), broken: randomUUID() };
const invoice = { good: randomUUID(), broken: randomUUID() };
const FAKE_PDF = Buffer.from(`%PDF-1.7 test ${run}\n`);

/** A fake Chromium that records what it was asked to print. */
function recorder(fail = false) {
  const htmls: string[] = [];
  return {
    htmls,
    render: async (html: string) => {
      htmls.push(html);
      if (fail) throw new Error("chromium crashed");
      return FAKE_PDF;
    },
  };
}

async function rowOf(id: string) {
  const [row] = await owner
    .select()
    .from(proformaInvoices)
    .where(eq(proformaInvoices.id, id));
  return row!;
}

async function stored(orderId: string): Promise<Buffer | null> {
  const object = await storage.get(invoiceKey(orderId));
  if (!object) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of object.body) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

beforeAll(async () => {
  const fixture = fixtureInvoice();
  await owner.insert(schema.user).values({
    id: placer,
    name: placer,
    email: `${placer.toLowerCase()}@example.test`,
  });
  await owner
    .insert(schema.organization)
    .values({ id: buyer, name: buyer, slug: buyer, createdAt: new Date() });
  await owner.insert(orders).values(
    Object.values(order).map((id) => ({
      id,
      number: `ORD-2026-I${run}-${id.slice(0, 4)}`,
      buyerOrgId: buyer,
      placedByUserId: placer,
      idempotencyKey: randomUUID(),
      requestHash: "test",
      buyerSnapshot: fixture.buyerSnapshot,
      deliverySnapshot: fixture.buyerSnapshot,
      netCents: fixture.netCents,
      vatCents: fixture.vatCents,
      grossCents: fixture.grossCents,
    })),
  );
  // A wrong setting at checkout: the issuer has no IBAN.
  const issuerWithoutIban: Record<string, unknown> = {
    ...(fixture.issuerSnapshot as Record<string, unknown>),
  };
  delete issuerWithoutIban.iban;
  await owner.insert(proformaInvoices).values([
    {
      ...fixture,
      id: invoice.good,
      orderId: order.good,
      buyerOrgId: buyer,
      number: `PF-2026-I${run}G`,
    },
    {
      ...fixture,
      id: invoice.broken,
      orderId: order.broken,
      buyerOrgId: buyer,
      number: `PF-2026-I${run}B`,
      issuerSnapshot: issuerWithoutIban,
    },
  ]);
});

afterAll(async () => {
  try {
    for (const id of Object.values(order))
      await storage.delete(invoiceKey(id)).catch(() => undefined);
    await owner
      .delete(proformaInvoices)
      .where(inArray(proformaInvoices.id, Object.values(invoice)));
    await owner.delete(orders).where(inArray(orders.id, Object.values(order)));
    await owner
      .delete(schema.organization)
      .where(eq(schema.organization.id, buyer));
    await owner.delete(schema.user).where(eq(schema.user.id, placer));
  } finally {
    await ownerPool.end();
    await closeDb();
  }
});

describe("invoice.render", () => {
  it("renders the invoice's own HTML, stores invoices/<order id>.pdf and records the key and the time", async () => {
    const chromium = recorder();
    expect(
      await processInvoiceRender(
        { invoiceId: invoice.good },
        { render: chromium.render },
      ),
    ).toBe("rendered");

    expect(chromium.htmls).toHaveLength(1);
    expect(chromium.htmls[0]).toContain(`PF-2026-I${run}G`);
    expect(await stored(order.good)).toEqual(FAKE_PDF);
    const row = await rowOf(invoice.good);
    expect(row.storageKey).toBe(`invoices/${order.good}.pdf`);
    expect(row.pdfGeneratedAt).toBeInstanceOf(Date);
  });

  it("D13-B2: a repeated job is a no-op — nothing rendered, nothing written", async () => {
    const before = await rowOf(invoice.good);
    const chromium = recorder();
    expect(
      await processInvoiceRender(
        { invoiceId: invoice.good },
        { render: chromium.render },
      ),
    ).toBe("already_rendered");
    expect(chromium.htmls).toHaveLength(0);
    expect((await rowOf(invoice.good)).pdfGeneratedAt).toEqual(
      before.pdfGeneratedAt,
    );
  });

  it("a recorded key whose file is gone is rendered again", async () => {
    await storage.delete(invoiceKey(order.good));
    const chromium = recorder();
    expect(
      await processInvoiceRender(
        { invoiceId: invoice.good },
        { render: chromium.render },
      ),
    ).toBe("rendered");
    expect(chromium.htmls).toHaveLength(1);
    expect(await stored(order.good)).toEqual(FAKE_PDF);
  });

  it("a snapshot that fails its schema is not rendered and not retried (the job ends without throwing)", async () => {
    const chromium = recorder();
    expect(
      await processInvoiceRender(
        { invoiceId: invoice.broken },
        { render: chromium.render },
      ),
    ).toBe("broken_snapshot");
    expect(chromium.htmls).toHaveLength(0);
    expect(await stored(order.broken)).toBeNull();
    expect((await rowOf(invoice.broken)).storageKey).toBeNull();
  });

  it("a Chromium failure throws (pg-boss retries) and records nothing", async () => {
    await owner
      .update(proformaInvoices)
      .set({
        issuerSnapshot: fixtureInvoice().issuerSnapshot,
      })
      .where(eq(proformaInvoices.id, invoice.broken));
    const chromium = recorder(true);
    await expect(
      processInvoiceRender(
        { invoiceId: invoice.broken },
        { render: chromium.render },
      ),
    ).rejects.toThrow("chromium crashed");
    expect(await stored(order.broken)).toBeNull();
    expect((await rowOf(invoice.broken)).storageKey).toBeNull();
  });

  it("an unknown invoice id is logged and ends the job", async () => {
    const chromium = recorder();
    expect(
      await processInvoiceRender(
        { invoiceId: randomUUID() },
        { render: chromium.render },
      ),
    ).toBe("unknown_invoice");
    expect(chromium.htmls).toHaveLength(0);
  });
});
