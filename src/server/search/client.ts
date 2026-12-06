/**
 * The Meilisearch client (D7-B1) — server only: the key never reaches a browser.
 *
 * One client per process, created on first use (the web app and the worker both use it; Vitest points MEILI_HOST at
 * a Testcontainers Meilisearch). Every write in Meilisearch is a TASK that finishes later; `waitOk` waits for it and
 * turns a failed task into an exception, so a job fails (and pg-boss retries it) instead of silently losing a write.
 *
 * Every HTTP request gives up after MEILI_REQUEST_TIMEOUT_MS (mentor review D1): without it, a Meilisearch that
 * accepts the connection but never answers would hang the catalogue page and the worker's sync jobs. Waiting for a
 * task (`waitOk`) is many short requests, each under the same limit, plus its own overall timeout.
 */
import { Meilisearch, type EnqueuedTaskPromise } from "meilisearch";
import { env } from "@/env.core";

/** The longest one HTTP request to Meilisearch may take. */
export const MEILI_REQUEST_TIMEOUT_MS = 3_000;

let client: Meilisearch | undefined;

/** A client with the request timeout; `searchClient()` is the one the app uses. */
export function createSearchClient(host: string, apiKey: string): Meilisearch {
  return new Meilisearch({ host, apiKey, timeout: MEILI_REQUEST_TIMEOUT_MS });
}

export function searchClient(): Meilisearch {
  client ??= createSearchClient(env.MEILI_HOST, env.MEILI_API_KEY);
  return client;
}

/** Waits for a Meilisearch task and throws when it did not succeed. */
export async function waitOk(
  task: EnqueuedTaskPromise,
  timeoutMs = 30_000,
): Promise<void> {
  const done = await task.waitTask({ timeout: timeoutMs });
  if (done.status !== "succeeded") {
    throw new Error(
      `Meilisearch task ${done.uid} (${done.type}) ended as ${done.status}: ${done.error?.message ?? "no error message"}`,
    );
  }
}
