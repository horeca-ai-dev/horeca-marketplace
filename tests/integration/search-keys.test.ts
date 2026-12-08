/**
 * The two scoped Meilisearch keys of the servers (mentor review E1; README → Deployment → Meilisearch keys), against a
 * real Meilisearch (Testcontainers), whose master key is MEILI_API_KEY here.
 *
 * The keys are created the way the README creates them (keys API, master key, the same actions), but for this file's
 * OWN index instead of `products`. What it proves:
 *   worker key  the real reindex and sync code works with it on an index that does not exist yet — every call the
 *               worker, the nightly reindex and `search-reindex.mjs` make;
 *   web key     it can search (the only call web makes: `multiSearch` in searchProducts) and cannot change settings or
 *               documents — the "done when" of E1;
 *   the README's claims: without `indexes.create` a missing index is not created, and a key's value is
 *               HMAC-SHA256(master key, uid), so the same uid gives the same key again after a `staging-reset`.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { Meilisearch } from "meilisearch";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "@/env.core";
import { createSearchClient, waitOk } from "@/server/search/client";
import type { ProductDocument } from "@/server/search/document";

/** The actions of README → Meilisearch keys. Change them there and in the runbook commands too. */
const WEB_ACTIONS = ["search"];
const WORKER_ACTIONS = [
  "documents.add",
  "documents.get",
  "documents.delete",
  "settings.update",
  "indexes.create",
  "tasks.get",
];

const run = randomBytes(4).toString("hex");
const indexName = `test_keys_${run}`;
const options = { index: indexName };

const host = env.MEILI_HOST;
const masterKey = env.MEILI_API_KEY;
const master = createSearchClient(host, masterKey);

let web: Meilisearch;
let workerKey: string;
const keyUids: string[] = [];

async function createKey(
  name: string,
  actions: string[],
  indexes = [indexName],
  uid?: string,
): Promise<string> {
  const created = await master.createKey({
    name: `${name}_${run}`,
    actions,
    indexes,
    expiresAt: null,
    ...(uid ? { uid } : {}),
  });
  keyUids.push(created.uid);
  return created.key;
}

/** The sync module as the worker loads it: a fresh module graph whose client is built with the worker key. */
async function asWorker() {
  vi.resetModules();
  vi.stubEnv("MEILI_API_KEY", workerKey);
  const [sync, db] = await Promise.all([
    import("@/server/search/sync"),
    import("@/server/db/client"),
  ]);
  return { ...sync, closeDb: db.closeDb };
}

beforeAll(async () => {
  workerKey = await createKey("worker", WORKER_ACTIONS);
  web = createSearchClient(host, await createKey("web", WEB_ACTIONS));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await master.deleteIndexIfExists(indexName);
  for (const uid of keyUids) await master.deleteKey(uid);
});

describe("worker key", () => {
  it("runs the reindex and the sync on a missing index: settings, add, list, delete, wait for the task", async () => {
    const { reindexProducts, pruneIndex, closeDb } = await asWorker();
    try {
      // settings.update + indexes.create (the index does not exist), documents.add for whatever is visible,
      // documents.get in the prune step, tasks.get in every waitOk.
      await reindexProducts(options);
      expect(
        (await master.index(indexName).getSettings()).displayedAttributes,
      ).toEqual(["id"]);

      // A document Postgres does not know: the prune step lists it (documents.get) and removes it (documents.delete).
      const ghost = randomUUID();
      const worker = createSearchClient(host, workerKey);
      await waitOk(
        worker
          .index<ProductDocument>(indexName)
          .addDocuments([{ id: ghost } as ProductDocument], {
            primaryKey: "id",
          }),
      );
      const result = await pruneIndex(new Set(), options);
      expect(result.removed).toBeGreaterThanOrEqual(1);
      const left = await master.index(indexName).search("", { limit: 1000 });
      expect(left.hits.map((hit) => hit.id as string)).not.toContain(ghost);
    } finally {
      await closeDb();
    }
  }, 120_000);

  it("reaches no other index and cannot search", async () => {
    const worker = createSearchClient(host, workerKey);
    await expect(
      worker.index(`${indexName}_other`).addDocuments([{ id: "x" }]),
    ).rejects.toMatchObject({ cause: { code: "invalid_api_key" } });
    await expect(worker.index(indexName).search("")).rejects.toMatchObject({
      cause: { code: "invalid_api_key" },
    });
  });
});

describe("web key", () => {
  it("searches its index", async () => {
    const { results } = await web.multiSearch({
      queries: [{ indexUid: indexName, q: "" }],
    });
    expect(results).toHaveLength(1);
  });

  it("cannot change settings, add, list or delete documents, or read keys", async () => {
    const index = web.index(indexName);
    const refused = { cause: { code: "invalid_api_key" } };
    await expect(
      index.updateSettings({ displayedAttributes: ["*"] }),
    ).rejects.toMatchObject(refused);
    await expect(index.addDocuments([{ id: "x" }])).rejects.toMatchObject(
      refused,
    );
    await expect(index.getDocuments()).rejects.toMatchObject(refused);
    await expect(index.deleteDocuments(["x"])).rejects.toMatchObject(refused);
    await expect(index.delete()).rejects.toMatchObject(refused);
    await expect(web.getKeys()).rejects.toMatchObject(refused);
  });
});

describe("what the README says about keys", () => {
  it("without indexes.create a key cannot create a missing index", async () => {
    const missing = `${indexName}_missing`;
    const key = await createKey(
      "nocreate",
      WORKER_ACTIONS.filter((action) => action !== "indexes.create"),
      [missing],
    );
    const client = createSearchClient(host, key);
    // Refused at once or accepted and failed as a task — either way the write does not happen.
    await expect(
      waitOk(client.index(missing).addDocuments([{ id: "x" }])),
    ).rejects.toThrow();
    await expect(master.getIndex(missing)).rejects.toMatchObject({
      cause: { code: "index_not_found" },
    });
  });

  it("a key is HMAC-SHA256(master key, uid): the same uid gives the same key again", async () => {
    const uid = "00000000-0000-4000-8000-0000000000e1";
    const key = await createKey("fixed", WEB_ACTIONS, [indexName], uid);
    expect(key).toBe(createHmac("sha256", masterKey).update(uid).digest("hex"));
    await master.deleteKey(uid);
    keyUids.splice(keyUids.indexOf(uid), 1);
    expect(await createKey("fixed", WEB_ACTIONS, [indexName], uid)).toBe(key);
  });
});
