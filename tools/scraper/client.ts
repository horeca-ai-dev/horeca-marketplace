/**
 * The ONLY place the scraper makes HTTP requests. Every request:
 *   1. has the host's robots.txt read first (once per run) and is checked against it — a disallowed
 *      URL is logged and NOT requested; if robots.txt cannot be read, nothing on that host is requested
 *   2. waits for the rate limiter (never faster than `minDelayMs`, or the site's Crawl-delay if longer)
 *   3. carries our User-Agent, and does not follow redirects (a redirect could leave the checked host)
 * There are no retries: a failed page is logged and skipped.
 */
import { createRateLimiter, type Clock } from "./rate-limit";
import { ALLOW_ALL, parseRobots, type Robots } from "./robots";
import type { Log } from "./types";

/** The name robots.txt groups are matched against — the first token of our User-Agent. */
export const PRODUCT_TOKEN = "horeca-student-scraper";
const VERSION = "0.1";

/** Says who we are, why we ask, and how to reach us. `contact` is given per run, never committed. */
export function userAgent(contact: string): string {
  return `${PRODUCT_TOKEN}/${VERSION} (student project, one-off catalogue sample; contact: ${contact})`;
}

export type FetchLike = (
  url: string,
  init: {
    headers: Record<string, string>;
    redirect: "follow" | "manual";
    signal: AbortSignal;
  },
) => Promise<{ status: number; url: string; text(): Promise<string> }>;

export type GetResult =
  { ok: true; body: string } | { ok: false; reason: string };

export type PoliteClient = {
  get(url: string): Promise<GetResult>;
  /** Requests actually sent, robots.txt included. */
  requestCount(): number;
};

export type PoliteClientOptions = {
  fetch: FetchLike;
  /** Full User-Agent header. */
  userAgent: string;
  /** The name robots.txt groups are matched against (the User-Agent's first token). */
  productToken: string;
  minDelayMs: number;
  clock: Clock;
  log: Log;
  timeoutMs?: number;
};

export function createPoliteClient(options: PoliteClientOptions): PoliteClient {
  const { clock, log, minDelayMs, userAgent, productToken } = options;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const limiter = createRateLimiter(clock);
  /** null = robots.txt could not be read → the host is off limits for this run. */
  const robotsByOrigin = new Map<string, Promise<Robots | null>>();
  let requests = 0;

  async function send(
    url: string,
    redirect: "follow" | "manual",
    delayMs: number,
  ) {
    await limiter.wait(new URL(url).host, delayMs);
    requests += 1;
    return options.fetch(url, {
      headers: { "User-Agent": userAgent, Accept: "text/html,text/plain" },
      redirect,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async function loadRobots(origin: string): Promise<Robots | null> {
    const robotsUrl = `${origin}/robots.txt`;
    try {
      // RFC 9309: redirects are followed for robots.txt — but only within the same host.
      const response = await send(robotsUrl, "follow", minDelayMs);
      if (new URL(response.url).origin !== origin) {
        log(`robots: ${robotsUrl} redirects to another host — host skipped`);
        return null;
      }
      if (response.status === 200) {
        return parseRobots(await response.text(), productToken);
      }
      if (response.status >= 400 && response.status < 500) {
        log(`robots: ${robotsUrl} → ${response.status}, no rules (RFC 9309)`);
        return ALLOW_ALL;
      }
      log(`robots: ${robotsUrl} → ${response.status} — host skipped`);
      return null;
    } catch (error) {
      log(`robots: ${robotsUrl} failed (${describe(error)}) — host skipped`);
      return null;
    }
  }

  return {
    requestCount: () => requests,
    async get(url) {
      const target = new URL(url);
      if (target.protocol !== "https:") {
        return { ok: false, reason: "not an https URL" };
      }
      let robotsPromise = robotsByOrigin.get(target.origin);
      if (!robotsPromise) {
        robotsPromise = loadRobots(target.origin);
        robotsByOrigin.set(target.origin, robotsPromise);
      }
      const robots = await robotsPromise;
      if (!robots) return { ok: false, reason: "robots.txt unavailable" };
      if (!robots.isAllowed(target.pathname + target.search)) {
        return { ok: false, reason: "disallowed by robots.txt" };
      }

      const crawlDelayMs = (robots.crawlDelaySeconds ?? 0) * 1000;
      try {
        const response = await send(
          url,
          "manual",
          Math.max(minDelayMs, crawlDelayMs),
        );
        if (response.status !== 200) {
          return { ok: false, reason: `HTTP ${response.status}` };
        }
        return { ok: true, body: await response.text() };
      } catch (error) {
        return { ok: false, reason: describe(error) };
      }
    },
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}
