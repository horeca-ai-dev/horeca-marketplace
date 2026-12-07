/**
 * /api/health without a database (the database checks themselves: tests/integration/health.test.ts): the rule
 * that only Postgres and the migration version can make the report "down" (behind → down, ahead → only
 * "degraded", MR-A5), the mock-services check, and the route's status code.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HealthReport } from "./health";

// Importing the module must not open a database or a storage client.
vi.mock("@/server/db/queries/health", () => ({
  migrationState: vi.fn(async () => "ok"),
  oldestWaitingJobAgeSeconds: vi.fn(async () => 0),
}));
vi.mock("@/server/storage", () => ({ storage: { ping: vi.fn() } }));
// A failed check is logged as an error; the tests fail checks on purpose.
vi.mock("@/server/logger", () => ({
  getLogger: () => ({ error: vi.fn() }),
}));

const { checkMockServices, overallStatus } = await import("./health");

const ALL_OK: HealthReport["checks"] = {
  database: "ok",
  migrations: "ok",
  search: "ok",
  mail: "ok",
  storage: "ok",
  worker: "ok",
  mockServices: "ok",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("@/server/health");
  vi.resetModules();
});

describe("overallStatus", () => {
  it("everything ok → ok", () => {
    expect(overallStatus(ALL_OK)).toBe("ok");
  });

  it.each(["search", "mail", "storage", "worker", "mockServices"] as const)(
    "%s not ok → degraded, never down",
    (check) => {
      expect(overallStatus({ ...ALL_OK, [check]: "degraded" })).toBe(
        "degraded",
      );
      expect(overallStatus({ ...ALL_OK, [check]: "unknown" })).toBe("degraded");
    },
  );

  it("database ahead of the image (a rollback past a migration) → degraded, not down", () => {
    expect(overallStatus({ ...ALL_OK, migrations: "ahead" })).toBe("degraded");
    // … and still degraded, not worse, when an optional check fails too.
    expect(
      overallStatus({ ...ALL_OK, migrations: "ahead", worker: "degraded" }),
    ).toBe("degraded");
  });

  it("migrations behind or unreadable → down, whatever the rest says", () => {
    expect(overallStatus({ ...ALL_OK, migrations: "behind" })).toBe("down");
    expect(overallStatus({ ...ALL_OK, migrations: "unknown" })).toBe("down");
    expect(
      overallStatus({ ...ALL_OK, migrations: "behind", search: "degraded" }),
    ).toBe("down");
  });

  it("database down → down, even with migrations reported ahead", () => {
    expect(
      overallStatus({ ...ALL_OK, database: "down", migrations: "ahead" }),
    ).toBe("down");
  });

  it("only the database and the migration version make it down", () => {
    expect(
      overallStatus({ ...ALL_OK, database: "down", migrations: "unknown" }),
    ).toBe("down");
    expect(overallStatus({ ...ALL_OK, migrations: "behind" })).toBe("down");
    // … and stay down whatever mock-services says.
    expect(
      overallStatus({ ...ALL_OK, database: "down", mockServices: "degraded" }),
    ).toBe("down");
  });
});

describe("checkMockServices", () => {
  const stubFetch = (impl: () => Promise<Response>) => {
    const fetchMock = vi.fn(impl);
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("asks GET /health on the supplier API's host; 200 → ok", async () => {
    vi.stubEnv("SUPPLIER_API_URL", "http://mock-services:4010");
    const fetchMock = stubFetch(async () =>
      Response.json({ status: "ok" }, { status: 200 }),
    );
    await expect(checkMockServices()).resolves.toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as unknown as [URL];
    expect(String(url)).toBe("http://mock-services:4010/health");
  });

  it("an error status → degraded", async () => {
    vi.stubEnv("SUPPLIER_API_URL", "http://mock-services:4010");
    stubFetch(async () => new Response(null, { status: 503 }));
    await expect(checkMockServices()).resolves.toBe("degraded");
  });

  it("no answer (refused, timed out) → degraded, and nothing is thrown", async () => {
    vi.stubEnv("SUPPLIER_API_URL", "http://mock-services:4010");
    stubFetch(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(checkMockServices()).resolves.toBe("degraded");
    stubFetch(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    await expect(checkMockServices()).resolves.toBe("degraded");
  });
});

describe("GET /api/health", () => {
  async function respond(report: HealthReport) {
    vi.resetModules();
    vi.doMock("@/server/health", () => ({ healthReport: async () => report }));
    const { GET } = await import("@/app/api/health/route");
    return GET();
  }

  it("mock-services down → 200 with status degraded (a deploy is not stopped)", async () => {
    const checks = { ...ALL_OK, mockServices: "degraded" } as const;
    const res = await respond({ status: overallStatus(checks), checks });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    await expect(res.json()).resolves.toEqual({ status: "degraded", checks });
  });

  it("database ahead of the image → 200 with status degraded (a rollback passes the gate)", async () => {
    const checks = { ...ALL_OK, migrations: "ahead" } as const;
    const res = await respond({ status: overallStatus(checks), checks });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: "degraded", checks });
  });

  it("migrations behind → 503", async () => {
    const checks = { ...ALL_OK, migrations: "behind" } as const;
    const res = await respond({ status: overallStatus(checks), checks });
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ status: "down", checks });
  });

  it("database down → 503", async () => {
    const checks = {
      ...ALL_OK,
      database: "down",
      migrations: "unknown",
    } as const;
    const res = await respond({ status: overallStatus(checks), checks });
    expect(res.status).toBe(503);
  });
});
