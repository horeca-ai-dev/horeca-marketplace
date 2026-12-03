import { describe, expect, it } from "vitest";
import { createPoliteClient, PRODUCT_TOKEN, userAgent } from "./client";
import { fakeClock, fakeFetch, type FakeResponse } from "./testing";

const ORIGIN = "https://shop.example";
const ROBOTS = `${ORIGIN}/robots.txt`;
const UA = userAgent("someone@example.com");

function setup(pages: Record<string, FakeResponse | Error>) {
  const clock = fakeClock();
  const fetch = fakeFetch(clock, pages);
  const logs: string[] = [];
  const client = createPoliteClient({
    fetch,
    userAgent: UA,
    productToken: PRODUCT_TOKEN,
    minDelayMs: 3000,
    clock,
    log: (message) => logs.push(message),
  });
  return { client, fetch, logs };
}

describe("polite client", () => {
  it("reads robots.txt before the first page, and only once per host", async () => {
    const { client, fetch } = setup({
      [ROBOTS]: { body: "User-agent: *\nAllow: /" },
      [`${ORIGIN}/a`]: { body: "A" },
      [`${ORIGIN}/b`]: { body: "B" },
    });
    expect(await client.get(`${ORIGIN}/a`)).toEqual({ ok: true, body: "A" });
    expect(await client.get(`${ORIGIN}/b`)).toEqual({ ok: true, body: "B" });
    expect(fetch.calls.map((call) => call.url)).toEqual([
      ROBOTS,
      `${ORIGIN}/a`,
      `${ORIGIN}/b`,
    ]);
    expect(client.requestCount()).toBe(3);
  });

  it("never requests a disallowed URL (query string included)", async () => {
    const { client, fetch } = setup({
      [ROBOTS]: { body: "User-agent: *\nDisallow: /admin/\nDisallow: /*?q=" },
      [`${ORIGIN}/admin/x`]: { body: "secret" },
    });
    expect(await client.get(`${ORIGIN}/admin/x`)).toEqual({
      ok: false,
      reason: "disallowed by robots.txt",
    });
    expect((await client.get(`${ORIGIN}/search?q=a`)).ok).toBe(false);
    expect(fetch.calls.map((call) => call.url)).toEqual([ROBOTS]);
  });

  it("requests nothing on a host whose robots.txt fails, answers 5xx or leaves the host", async () => {
    for (const robots of [
      new Error("connect timeout"),
      { status: 503 },
      {
        body: "User-agent: *\nAllow: /",
        finalUrl: "https://other.example/robots.txt",
      },
    ]) {
      const { client, fetch, logs } = setup({
        [ROBOTS]: robots,
        [`${ORIGIN}/a`]: { body: "A" },
      });
      expect(await client.get(`${ORIGIN}/a`)).toEqual({
        ok: false,
        reason: "robots.txt unavailable",
      });
      expect(await client.get(`${ORIGIN}/a`)).toMatchObject({ ok: false });
      expect(fetch.calls.map((call) => call.url)).toEqual([ROBOTS]);
      expect(logs.join("\n")).toContain("host skipped");
    }
  });

  it("treats a missing robots.txt (404) as no rules", async () => {
    const { client } = setup({ [`${ORIGIN}/a`]: { body: "A" } });
    expect(await client.get(`${ORIGIN}/a`)).toEqual({ ok: true, body: "A" });
  });

  it("starts requests at least 3 s apart, robots.txt included", async () => {
    const { client, fetch } = setup({
      [ROBOTS]: { body: "" },
      [`${ORIGIN}/a`]: { body: "A" },
      [`${ORIGIN}/b`]: { body: "B" },
    });
    await client.get(`${ORIGIN}/a`);
    await client.get(`${ORIGIN}/b`);
    expect(fetch.calls.map((call) => call.at)).toEqual([0, 3000, 6000]);
  });

  it("slows down to the site's Crawl-delay when it is longer than ours", async () => {
    const { client, fetch } = setup({
      [ROBOTS]: { body: "User-agent: *\nCrawl-delay: 10" },
      [`${ORIGIN}/a`]: { body: "A" },
      [`${ORIGIN}/b`]: { body: "B" },
    });
    await client.get(`${ORIGIN}/a`);
    await client.get(`${ORIGIN}/b`);
    expect(fetch.calls.map((call) => call.at)).toEqual([0, 10_000, 20_000]);
  });

  it("sends our User-Agent on every request and does not follow page redirects", async () => {
    const { client, fetch } = setup({
      [ROBOTS]: { body: "" },
      [`${ORIGIN}/moved`]: { status: 301 },
    });
    expect(await client.get(`${ORIGIN}/moved`)).toEqual({
      ok: false,
      reason: "HTTP 301",
    });
    expect(fetch.calls.map((call) => call.userAgent)).toEqual([UA, UA]);
    expect(fetch.calls.map((call) => call.redirect)).toEqual([
      "follow",
      "manual",
    ]);
  });

  it("reports a failed page without retrying, and refuses plain http", async () => {
    const { client, fetch } = setup({
      [ROBOTS]: { body: "" },
      [`${ORIGIN}/a`]: new Error("socket hang up"),
    });
    expect(await client.get(`${ORIGIN}/a`)).toEqual({
      ok: false,
      reason: "socket hang up",
    });
    expect(fetch.calls).toHaveLength(2);
    expect((await client.get("http://shop.example/a")).ok).toBe(false);
    expect(fetch.calls).toHaveLength(2);
  });
});

describe("userAgent", () => {
  it("starts with the product token and carries the contact", () => {
    expect(UA).toBe(
      "horeca-student-scraper/0.1 (student project, one-off catalogue sample; contact: someone@example.com)",
    );
    expect(UA.startsWith(`${PRODUCT_TOKEN}/`)).toBe(true);
  });
});
