/**
 * The Meilisearch client's request timeout (mentor review D1): a server that accepts the connection but never answers
 * must not hang the caller.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSearchClient, MEILI_REQUEST_TIMEOUT_MS } from "./client";

let silent: Server;
let host: string;

beforeAll(async () => {
  // Reads the request, never answers.
  silent = createServer(() => {});
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  host = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
});

afterAll(async () => {
  silent.closeAllConnections();
  await new Promise((resolve) => silent.close(resolve));
});

describe("createSearchClient", () => {
  it("gives up on a request after MEILI_REQUEST_TIMEOUT_MS (3 s)", async () => {
    expect(MEILI_REQUEST_TIMEOUT_MS).toBe(3_000);
    const started = Date.now();
    await expect(
      createSearchClient(host, "test-key").index("products").search("x"),
    ).rejects.toThrow();
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(MEILI_REQUEST_TIMEOUT_MS - 100);
    expect(waited).toBeLessThan(MEILI_REQUEST_TIMEOUT_MS + 1_500);
  }, 10_000);
});
