import { afterEach, describe, expect, it, vi } from "vitest";
import { passwordResetLink } from "./email-send";

afterEach(() => vi.unstubAllEnvs());

describe("passwordResetLink", () => {
  it("is Better Auth's reset route on the app's address, with our page as the callback", () => {
    vi.stubEnv("APP_URL", "https://horeca.test");
    expect(passwordResetLink("tok123")).toBe(
      "https://horeca.test/api/auth/reset-password/tok123?callbackURL=%2Freset-password",
    );
  });

  it("does not double the slash when APP_URL ends with one", () => {
    vi.stubEnv("APP_URL", "https://horeca.test/");
    expect(passwordResetLink("tok123")).toBe(
      "https://horeca.test/api/auth/reset-password/tok123?callbackURL=%2Freset-password",
    );
  });

  it("encodes a token so it cannot change the path or the query", () => {
    vi.stubEnv("APP_URL", "https://horeca.test");
    const link = passwordResetLink("a/b?c=d&e#f");
    expect(link).toBe(
      "https://horeca.test/api/auth/reset-password/a%2Fb%3Fc%3Dd%26e%23f?callbackURL=%2Freset-password",
    );
    expect(new URL(link).searchParams.get("callbackURL")).toBe(
      "/reset-password",
    );
  });
});
