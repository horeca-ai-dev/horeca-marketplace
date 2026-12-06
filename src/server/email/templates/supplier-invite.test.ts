import { describe, expect, it } from "vitest";
import { renderSupplierInvite } from "./supplier-invite";

const URL_WITH_QUERY =
  "https://horeca.test/api/auth/reset-password/abc123?callbackURL=%2Freset-password";

const input = {
  name: "Čedomir Đurović",
  company: "Primorka Oprema d.o.o.",
  email: "cedomir@primorka.test",
  url: URL_WITH_QUERY,
  days: 7,
};

describe("renderSupplierInvite", () => {
  it("has a Montenegrin subject, greets the owner and names the company, the validity and the login e-mail", async () => {
    const mail = await renderSupplierInvite(input);
    expect(mail.subject).toBe("Vaš nalog dobavljača na HoReCa Marketplace-u");
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain("Zdravo, Čedomir Đurović,");
      expect(body).toContain("Primorka Oprema d.o.o.");
      expect(body).toContain("Link važi 7 dana");
      expect(body).toContain("cedomir@primorka.test");
    }
    expect(mail.html).toContain('lang="sr-Latn-ME"');
  });

  it("puts the link in the button and in the visible fallback — in HTML and in the plain text", async () => {
    const mail = await renderSupplierInvite(input);
    const hrefs = mail.html.split(`href="${URL_WITH_QUERY}"`).length - 1;
    const shown = mail.html.split(`>${URL_WITH_QUERY}<`).length - 1;
    expect(hrefs).toBe(2);
    expect(shown).toBe(1);
    expect(mail.text).toContain(URL_WITH_QUERY);
  });

  it("escapes HTML in the name and the company (both typed by the admin)", async () => {
    const mail = await renderSupplierInvite({
      ...input,
      name: '<script>alert("x")</script>',
      company: "<b>Firma</b>",
    });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>Firma</b>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});
