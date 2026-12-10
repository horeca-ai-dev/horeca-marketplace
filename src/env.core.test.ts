import { afterEach, describe, expect, it, vi } from "vitest";
import { assertEnv, env } from "./env.core";

const SECRET = "postgresql://horeca_owner:very-secret-pw@db:5432/horeca";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("assertEnv", () => {
  it("lists every missing key of the role in one error", () => {
    vi.stubEnv("SKIP_ENV_VALIDATION", "");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("SMTP_URL", "");
    vi.stubEnv("EMAIL_FROM", "");
    expect(() => assertEnv("worker")).toThrow(/SMTP_URL is not set/);
    expect(() => assertEnv("worker")).toThrow(/EMAIL_FROM is not set/);
  });

  it("passes for migrate with only the owner URL, and never prints values", () => {
    vi.stubEnv("SKIP_ENV_VALIDATION", "");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("DATABASE_MIGRATE_URL", SECRET);
    expect(() => assertEnv("migrate")).not.toThrow();

    vi.stubEnv("DATABASE_MIGRATE_URL", "http://x:very-secret-pw@db");
    let message = "";
    try {
      assertEnv("migrate");
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/DATABASE_MIGRATE_URL/);
    expect(message).not.toMatch(/very-secret-pw/);
  });

  it("requires an AI provider only when AI is enabled: Claude's key + model, or else Groq's (ADR 018)", () => {
    const aiProblems = () => {
      try {
        assertEnv("web");
      } catch (err) {
        return (err as Error).message
          .split("\n")
          .filter((line) => /ANTHROPIC|GROQ/.test(line));
      }
      return [];
    };
    vi.stubEnv("SKIP_ENV_VALIDATION", "");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("AI_ENABLED", "true");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "");
    expect(aiProblems()).toEqual([
      "  - ANTHROPIC_API_KEY or GROQ_API_KEY must be set when AI_ENABLED=true",
    ]);
    vi.stubEnv("GROQ_API_KEY", "test-groq-key");
    vi.stubEnv("GROQ_MODEL", "");
    expect(aiProblems()).toEqual(["  - GROQ_MODEL is not set"]);
    vi.stubEnv("GROQ_MODEL", "openai/gpt-oss-120b");
    expect(aiProblems()).toEqual([]);
    vi.stubEnv("ANTHROPIC_API_KEY", "test-anthropic-key");
    vi.stubEnv("ANTHROPIC_MODEL", "");
    expect(aiProblems()).toEqual(["  - ANTHROPIC_MODEL is not set"]);
    vi.stubEnv("AI_ENABLED", "false");
    expect(aiProblems()).toEqual([]);
  });

  it("is skipped by the build-time switch and during next build", () => {
    vi.stubEnv("DATABASE_MIGRATE_URL", "");
    vi.stubEnv("SKIP_ENV_VALIDATION", "1");
    expect(() => assertEnv("migrate")).not.toThrow();
    vi.stubEnv("SKIP_ENV_VALIDATION", "");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    expect(() => assertEnv("migrate")).not.toThrow();
  });
});

describe("env getters", () => {
  it("apply defaults and reject typos in flags", () => {
    vi.stubEnv("REGISTRATION_OPEN", "");
    vi.stubEnv("MIGRATIONS_DIR", "");
    expect(env.REGISTRATION_OPEN).toBe(false);
    expect(env.MIGRATIONS_DIR).toBe("src/server/db/migrations");
    vi.stubEnv("REGISTRATION_OPEN", "ture");
    expect(() => env.REGISTRATION_OPEN).toThrow(/REGISTRATION_OPEN/);
  });

  it("throw when a required key is read but unset", () => {
    vi.stubEnv("DATABASE_URL", "");
    expect(() => env.DATABASE_URL).toThrow(/DATABASE_URL is not set/);
    expect(env.has("DATABASE_URL")).toBe(false);
  });
});

describe("S3 media storage variables (decision 013)", () => {
  const S3 = {
    S3_ENDPOINT: "http://garage:3900",
    S3_REGION: "garage",
    S3_BUCKET: "horeca-media",
    S3_ACCESS_KEY_ID: "GK0123456789abcdef01234567",
    S3_SECRET_ACCESS_KEY: "s3cr3t-s3cr3t-s3cr3t-s3cr3t-s3cr3t-s3cr3t",
  };
  const stubAll = (over: Record<string, string> = {}) => {
    vi.stubEnv("SKIP_ENV_VALIDATION", "");
    vi.stubEnv("NEXT_PHASE", "");
    for (const [k, v] of Object.entries({ ...S3, ...over })) vi.stubEnv(k, v);
  };
  const problems = (role: "web" | "worker") => {
    try {
      assertEnv(role);
    } catch (err) {
      return (err as Error).message;
    }
    return "";
  };

  it.each(["web", "worker"] as const)(
    "%s needs every S3 key and names the missing ones",
    (role) => {
      stubAll({
        S3_ENDPOINT: "",
        S3_ACCESS_KEY_ID: "",
        S3_SECRET_ACCESS_KEY: "",
      });
      const message = problems(role);
      expect(message).toMatch(/S3_ENDPOINT is not set/);
      expect(message).toMatch(/S3_ACCESS_KEY_ID is not set/);
      expect(message).toMatch(/S3_SECRET_ACCESS_KEY is not set/);
    },
  );

  it("migrate does not need them", () => {
    stubAll({ S3_ENDPOINT: "", S3_BUCKET: "" });
    vi.stubEnv("DATABASE_MIGRATE_URL", SECRET);
    expect(() => assertEnv("migrate")).not.toThrow();
  });

  it.each(["ab", "Horeca-Media", "-media", "media-", "has space", "a_b_c"])(
    "rejects the bucket name %j",
    (bucket) => {
      stubAll({ S3_BUCKET: bucket });
      expect(problems("web")).toMatch(
        /S3_BUCKET is not a valid S3 bucket name/,
      );
    },
  );

  it("rejects an endpoint that is not a URL, and never prints the secret key", () => {
    stubAll({ S3_ENDPOINT: "garage:3900" });
    const message = problems("worker");
    expect(message).toMatch(/S3_ENDPOINT/);
    expect(message).not.toContain(S3.S3_SECRET_ACCESS_KEY);
    expect(message).not.toContain(S3.S3_ACCESS_KEY_ID);
  });

  it('path-style is on by default (Garage) and only an explicit "false" turns it off', () => {
    stubAll();
    vi.stubEnv("S3_FORCE_PATH_STYLE", "");
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    vi.stubEnv("S3_FORCE_PATH_STYLE", "false");
    expect(env.S3_FORCE_PATH_STYLE).toBe(false);
    vi.stubEnv("S3_FORCE_PATH_STYLE", "flase");
    expect(problems("web")).toMatch(/S3_FORCE_PATH_STYLE/);
  });

  it("MEDIA_DIR is gone: nothing asks for it any more", () => {
    stubAll();
    vi.stubEnv("MEDIA_DIR", "");
    expect(problems("web")).not.toMatch(/MEDIA_DIR/);
  });
});

describe("mock-services role (D6-A3)", () => {
  const clean = () => {
    vi.stubEnv("SKIP_ENV_VALIDATION", "");
    vi.stubEnv("NEXT_PHASE", "");
    for (const key of [
      "DATABASE_URL",
      "MOCK_SERVICES_PORT",
      "MOCK_SERVICES_HOST",
      "MOCK_SUPPLIER_BEHAVIOUR",
      "MOCK_DEFAULT_STOCK",
      "MOCK_GATEWAY_PUBLIC_URL",
      "MOCK_GATEWAY_ADMIN_USER",
      "MOCK_GATEWAY_ADMIN_PASSWORD",
    ])
      vi.stubEnv(key, "");
  };
  /** The keys mock-services needs: the supplier API's and the gateway's (the same values web uses). */
  const keys = () => {
    vi.stubEnv("SUPPLIER_API_KEY", "some-key");
    vi.stubEnv("PAYMENT_GATEWAY_API_KEY", "gateway-key");
    vi.stubEnv("PAYMENT_WEBHOOK_SECRET", "w".repeat(32));
  };

  it("needs only its keys (supplier API, gateway key, webhook secret) — no database or storage variables", () => {
    clean();
    keys();
    expect(() => assertEnv("mock-services")).not.toThrow();
    for (const key of [
      "SUPPLIER_API_KEY",
      "PAYMENT_GATEWAY_API_KEY",
      "PAYMENT_WEBHOOK_SECRET",
    ]) {
      keys();
      vi.stubEnv(key, "");
      expect(() => assertEnv("mock-services")).toThrow(
        new RegExp(`${key} is not set`),
      );
    }
  });

  it("the gateway: public URL defaults to 127.0.0.1:4010 and must be http(s); the admin is optional, its password 12+", () => {
    clean();
    keys();
    expect(env.MOCK_GATEWAY_PUBLIC_URL).toBe("http://127.0.0.1:4010");
    expect(env.MOCK_GATEWAY_ADMIN_USER).toBeUndefined();
    expect(env.MOCK_GATEWAY_ADMIN_PASSWORD).toBeUndefined();
    vi.stubEnv("MOCK_GATEWAY_PUBLIC_URL", "ftp://example.test");
    expect(() => assertEnv("mock-services")).toThrow(/MOCK_GATEWAY_PUBLIC_URL/);
    vi.stubEnv("MOCK_GATEWAY_PUBLIC_URL", "https://staging.example");
    vi.stubEnv("MOCK_GATEWAY_ADMIN_USER", "admin");
    vi.stubEnv("MOCK_GATEWAY_ADMIN_PASSWORD", "short");
    expect(() => assertEnv("mock-services")).toThrow(
      /MOCK_GATEWAY_ADMIN_PASSWORD must be at least 12 characters/,
    );
    vi.stubEnv("MOCK_GATEWAY_ADMIN_PASSWORD", "long-enough-pass");
    expect(() => assertEnv("mock-services")).not.toThrow();
  });

  it("defaults to 127.0.0.1:4010, an empty behaviour and 100 units", () => {
    clean();
    expect(env.MOCK_SERVICES_PORT).toBe(4010);
    expect(env.MOCK_SERVICES_HOST).toBe("127.0.0.1");
    expect(env.MOCK_SUPPLIER_BEHAVIOUR).toBe("{}");
    expect(env.MOCK_DEFAULT_STOCK).toBe(100);
  });

  it("rejects a port or default stock that is not a whole number in range", () => {
    clean();
    keys();
    vi.stubEnv("MOCK_SERVICES_PORT", "http");
    expect(() => assertEnv("mock-services")).toThrow(/MOCK_SERVICES_PORT/);
    vi.stubEnv("MOCK_SERVICES_PORT", "4010");
    vi.stubEnv("MOCK_DEFAULT_STOCK", "-1");
    expect(() => assertEnv("mock-services")).toThrow(/MOCK_DEFAULT_STOCK/);
  });
});

describe("PAYMENT_CALLBACK_URL (optional, web)", () => {
  it("may be unset or empty (the servers' Compose passes an empty value when it is not set)", () => {
    vi.stubEnv("PAYMENT_CALLBACK_URL", "");
    expect(env.PAYMENT_CALLBACK_URL).toBeUndefined();
  });

  it("must be an http(s) URL when set — the web refuses to start otherwise", () => {
    vi.stubEnv("SKIP_ENV_VALIDATION", "");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("PAYMENT_CALLBACK_URL", "http://web:3000/api/payments/callback");
    expect(env.PAYMENT_CALLBACK_URL).toBe(
      "http://web:3000/api/payments/callback",
    );
    for (const bad of ["web:3000/api/payments/callback", "ftp://web/cb"]) {
      vi.stubEnv("PAYMENT_CALLBACK_URL", bad);
      expect(() => assertEnv("web")).toThrow(/PAYMENT_CALLBACK_URL/);
    }
  });
});
