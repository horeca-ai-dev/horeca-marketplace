/**
 * Worker entry point (D2-B4) — `pnpm worker:dev` locally, the `worker` container on the server.
 *
 * Connects as horeca_worker for pg-boss (fetch / complete / maintenance / cron). Processors open
 * withSystemTx() for system work, or withTx(actor) for jobs that act for a user (CSV import).
 *
 * Every processor: parse the payload with its Zod schema (untrusted!), re-read rows by id, re-check
 * state, be idempotent (pg-boss may deliver a job twice after a crash).
 */
import type { JobWithMetadata } from "pg-boss";
import { assertEnv } from "@/env.core";
import { closeDb } from "@/server/db/client";
import { closeEmail } from "@/server/email/send";
import { processAiSearch } from "@/server/jobs/ai-search";
import { processAiSuggest } from "@/server/jobs/ai-suggest";
import { createWorkerBoss } from "@/server/jobs/boss";
import { processCsvImport } from "@/server/jobs/csv-import";
import { processEmailSend } from "@/server/jobs/email-send";
import { processImagePurge } from "@/server/jobs/image-purge";
import { processImageResize } from "@/server/jobs/image-resize";
import { processInvoiceRender } from "@/server/jobs/invoice-render";
import { processPaymentEvent } from "@/server/jobs/payment-event";
import { processPaymentRefund } from "@/server/jobs/payment-refund";
import {
  PAYMENT_EXPIRE_CRON,
  processPaymentExpire,
} from "@/server/jobs/payment-expire";
import {
  processSearchReindex,
  SEARCH_REINDEX_CRON,
} from "@/server/jobs/search-reindex";
import { processStockSync, STOCK_SYNC_CRON } from "@/server/jobs/stock-sync";
import { processSupplierSubmit } from "@/server/jobs/supplier-submit";
import { queues, type Payload, type QueueName } from "@/server/jobs/queues";
import {
  parseSearchSyncBatch,
  processSearchSync,
} from "@/server/jobs/search-sync";
import { APP_TIME_ZONE } from "@/i18n/config";
import { getLogger } from "@/server/logger";
import { ensureProductIndexSettings } from "@/server/search/sync";

const log = getLogger("worker");

// Refuse to start with a missing or malformed variable (lists every problem at once).
try {
  assertEnv("worker");
} catch (err: unknown) {
  log.fatal({ err }, "invalid environment");
  process.exit(1);
}

const boss = createWorkerBoss();
boss.on("error", (err) => log.error({ err }, "pg-boss error"));

/**
 * Registers one processor. A payload that fails its schema throws → the job fails; pg-boss retries
 * it (default retryLimit 2) and then leaves it in state "failed", where we can inspect it.
 */
async function handle<Q extends QueueName>(
  queue: Q,
  processor: (data: Payload<Q>, job: JobWithMetadata<unknown>) => Promise<void>,
) {
  // includeMetadata: a processor may need `retryCount` / `retryLimit` (the image job marks its row failed on the last try).
  await boss.work(queue, { includeMetadata: true }, async ([job]) => {
    if (!job) return;
    const parsed = queues[queue].safeParse(job.data);
    if (!parsed.success)
      throw new Error(`invalid payload for ${queue}: ${parsed.error.message}`);
    await processor(parsed.data as Payload<Q>, job);
  });
}

async function main() {
  await boss.start();

  // The search index settings at start (mentor review D1), so a fresh or restarted Meilisearch has its filters before
  // the first search. Not awaited: a Meilisearch that is down must not stop the worker — the first sync job tries again.
  ensureProductIndexSettings().then(
    () => log.info("search index settings applied"),
    (err: unknown) =>
      log.warn({ err }, "search index settings not applied at start"),
  );

  await handle("email.send", (data) => processEmailSend(data));

  await handle("image.purge", (data) => processImagePurge(data));

  // One PDF at a time (work() takes one job per call): Chromium must fit the worker's memory limit (D5-A4).
  await handle("invoice.render", (data) =>
    processInvoiceRender(data).then(() => undefined),
  );

  // Card payment events (D11-B2d): the processor asks the gateway and throws when it does not answer → retried.
  await handle("payment.event", (data) =>
    processPaymentEvent(data).then(() => undefined),
  );

  // Refunds of cancelled paid card parts (D12-B1): asks the gateway, throws when it does not answer → retried.
  await handle("payment.refund", (data) =>
    processPaymentRefund(data).then(() => undefined),
  );

  await handle("supplier.submit", (data, job) =>
    processSupplierSubmit(data, {
      isLastAttempt: job.retryCount >= job.retryLimit,
    }),
  );

  await handle("image.resize", (data, job) =>
    processImageResize(data, {
      isLastAttempt: job.retryCount >= job.retryLimit,
    }),
  );

  // AI attribute suggestions (stretch S3): calls Claude only for a pending row while AI is on and under the daily cap.
  await handle("ai.suggest", (data, job) =>
    processAiSuggest(data, {
      isLastAttempt: job.retryCount >= job.retryLimit,
    }).then(() => undefined),
  );

  // AI search interpretations (stretch S4): the same checks; the page shows the plain search meanwhile.
  await handle("ai.search", (data, job) =>
    processAiSearch(data, {
      isLastAttempt: job.retryCount >= job.retryLimit,
    }).then(() => undefined),
  );

  await handle("csv.import", (data, job) =>
    processCsvImport(data, {
      isLastAttempt: job.retryCount >= job.retryLimit,
    }),
  );

  // Search sync in batches of up to 100 jobs (a CSV import enqueues one per changed product). A malformed payload is
  // skipped inside processSearchSync's parser, not allowed to fail the batch.
  await boss.work("search.sync", { batchSize: 100 }, async (jobs) => {
    await processSearchSync(parseSearchSyncBatch(jobs.map((job) => job.data)));
  });

  // Stock from the suppliers' APIs every 5 minutes (D7-B3). schedule() is an upsert, so every worker start may call
  // it. No retries: the next tick is at most 5 minutes away.
  await handle("stock.sync", () => processStockSync().then(() => undefined));
  await boss.schedule("stock.sync", STOCK_SYNC_CRON, {}, { retryLimit: 0 });

  // Card parts not paid in time (D15-B0): every 5 minutes; asks the gateway before it cancels. No retries: the next
  // tick is at most 5 minutes away, and an order whose gateway did not answer simply waits for it.
  await handle("payment.expire", () =>
    processPaymentExpire().then(() => undefined),
  );
  await boss.schedule(
    "payment.expire",
    PAYMENT_EXPIRE_CRON,
    {},
    { retryLimit: 0 },
  );

  // The whole search index rebuilt from Postgres every night at 03:00 Montenegro time (mentor review D1): repairs a
  // sync job that failed for good. Two retries 10 minutes apart if Meilisearch is down just then.
  await handle("search.reindex", () =>
    processSearchReindex().then(() => undefined),
  );
  await boss.schedule(
    "search.reindex",
    SEARCH_REINDEX_CRON,
    {},
    { tz: APP_TIME_ZONE, retryLimit: 2, retryDelay: 600 },
  );

  log.info("started");
}

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "finishing active jobs");
  await boss.stop({ graceful: true, timeout: 30_000 });
  await closeDb();
  closeEmail();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

main().catch((err: unknown) => {
  log.fatal({ err }, "failed to start");
  process.exit(1);
});
