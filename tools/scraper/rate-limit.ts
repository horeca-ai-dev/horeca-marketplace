/**
 * One request at a time per host, with a minimum time between request STARTS.
 * The clock and the sleep are injected, so the tests run without waiting.
 */

export type Clock = {
  now(): number;
  sleep(ms: number): Promise<void>;
};

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export type RateLimiter = {
  /** Resolves when the next request to `host` may start. Call it right before the request. */
  wait(host: string, minDelayMs: number): Promise<void>;
};

export function createRateLimiter(clock: Clock): RateLimiter {
  const lastStart = new Map<string, number>();
  // Calls are chained, so two callers can never be let through at the same moment.
  let queue: Promise<void> = Promise.resolve();

  return {
    wait(host, minDelayMs) {
      const turn = queue.then(async () => {
        const last = lastStart.get(host);
        if (last !== undefined) {
          const remaining = last + minDelayMs - clock.now();
          if (remaining > 0) await clock.sleep(remaining);
        }
        lastStart.set(host, clock.now());
      });
      queue = turn;
      return turn;
    },
  };
}
