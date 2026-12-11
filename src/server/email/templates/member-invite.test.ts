import { describe, expect, it } from "vitest";
import { renderMemberInvite } from "./member-invite";

const URL_WITH_QUERY =
  "https://horeca.test/api/auth/reset-password/abc123?callbackURL=%2Fnova-lozinka";

const input = {
  name: "Jelena Đukić",
  company: "Hotel Čaplja d.o.o.",
  email: "jelena@caplja.test",
  url: URL_WITH_QUERY,
  days: 7,
};

describe("renderMemberInvite", () => {
  it("has a Montenegrin subject with the company, greets the person and names the validity and the login e-mail", async () => {
    const mail = await renderMemberInvite(input);
    expect(mail.subject).toBe(
      "Pozivnica za tim firme Hotel Čaplja d.o.o. na HoReCa Marketplace-u",
    );
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain("Zdravo, Jelena Đukić,");
      expect(body).toContain("Hotel Čaplja d.o.o.");
      expect(body).toContain("Link važi 7 dana");
      expect(body).toContain("jelena@caplja.test");
    }
    expect(mail.html).toContain('lang="sr-Latn-ME"');
  });

  it("puts the link in the button and in the visible fallback — in HTML and in the plain text", async () => {
    const mail = await renderMemberInvite(input);
    const hrefs = mail.html.split(`href="${URL_WITH_QUERY}"`).length - 1;
    const shown = mail.html.split(`>${URL_WITH_QUERY}<`).length - 1;
    expect(hrefs).toBe(2);
    expect(shown).toBe(1);
    expect(mail.text).toContain(URL_WITH_QUERY);
  });

  it("escapes HTML in the name and the company (typed by people)", async () => {
    const mail = await renderMemberInvite({
      ...input,
      name: '<script>alert("x")</script>',
      company: "<b>Firma</b>",
    });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>Firma</b>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});
