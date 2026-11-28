import { describe, expect, it } from "vitest";
import { renderPasswordReset } from "./password-reset";

const URL_WITH_QUERY =
  "https://horeca.test/api/auth/reset-password/abc123?callbackURL=%2Freset-password";

describe("renderPasswordReset", () => {
  it("has a Montenegrin subject and greets the user by name", async () => {
    const mail = await renderPasswordReset({
      name: "Čedomir Đurović",
      url: URL_WITH_QUERY,
    });
    expect(mail.subject).toBe("Postavite novu lozinku");
    expect(mail.html).toContain("Zdravo, Čedomir Đurović,");
    expect(mail.text).toContain("Zdravo, Čedomir Đurović,");
    expect(mail.html).toContain('lang="sr-Latn-ME"');
  });

  it("puts the link in the button and in the visible fallback — in HTML and in the plain text", async () => {
    const mail = await renderPasswordReset({
      name: "Ana",
      url: URL_WITH_QUERY,
    });
    // This URL has no `&`, so HTML does not rewrite it: two links (the button and the fallback) + the visible text.
    const hrefs = mail.html.split(`href="${URL_WITH_QUERY}"`).length - 1;
    const shown = mail.html.split(`>${URL_WITH_QUERY}<`).length - 1;
    expect(hrefs).toBe(2);
    expect(shown).toBe(1);
    expect(mail.text).toContain(URL_WITH_QUERY);
  });

  it("escapes HTML in the name (a name is user input)", async () => {
    const mail = await renderPasswordReset({
      name: '<script>alert("x")</script>',
      url: URL_WITH_QUERY,
    });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;");
  });

  it("is a complete message: every text is translated, none of it is a leftover placeholder", async () => {
    const mail = await renderPasswordReset({
      name: "Ana",
      url: URL_WITH_QUERY,
    });
    for (const text of [mail.html, mail.text]) {
      expect(text).not.toMatch(/\{name\}|passwordReset\.|layout\./);
      expect(text).toContain("Postavite novu lozinku");
      expect(text).toContain("Link važi jedan sat");
      expect(text).toContain("Ako niste vi tražili promjenu lozinke");
    }
    expect(mail.html).toContain("HoReCa Marketplace");
  });

  it("the plain text version has no HTML in it", async () => {
    const mail = await renderPasswordReset({
      name: "Ana",
      url: URL_WITH_QUERY,
    });
    expect(mail.text).not.toMatch(/<[a-z!/][^>]*>/i);
  });
});
