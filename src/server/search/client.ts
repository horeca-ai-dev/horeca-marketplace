/**
 * The Meilisearch client (D7-B1) — server only: the key never reaches a browser.
 *
 * One client per process, created on first use (the web app and the worker both use it; Vitest points MEILI_HOST at
 * a Testcontainers Meilisearch). Every write in Meilisearch is a TASK that finishes later; `waitOk` waits for it and
 * turns a failed task into an exception, so a job fails (and pg-boss retries it) instead of silently losing a write.
 */
import { Meilisearch, type EnqueuedTaskPromise } from "meilisearch";
import { env } from "@/env.core";

let client: Meilisearch | undefined;

export function searchClient(): Meilisearch {
  client ??= new Meilisearch({
    host: env.MEILI_HOST,
    apiKey: env.MEILI_API_KEY,
  });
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
