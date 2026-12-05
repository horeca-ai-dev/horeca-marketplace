import { describe, expect, it } from "vitest";
import { renderAgreementDecided, renderAgreementRequested } from "./agreement";

// What the job sends: the supplier's list filtered to the waiting requests.
const SUPPLIER_URL = "https://horeca.test/supplier/contracts?status=requested";
const BUYER_URL = "https://horeca.test/buyer/contracts";

const decided = (over: Partial<Parameters<typeof renderAgreementDecided>[0]>) =>
  renderAgreementDecided({
    supplierName: "Đurđevak d.o.o.",
    accepted: true,
    paymentTermDays: null,
    supplierNote: null,
    url: BUYER_URL,
    ...over,
  });

describe("renderAgreementRequested", () => {
  it("names the buyer in the subject and the text, in Montenegrin, with the link to the supplier's contracts", async () => {
    const mail = await renderAgreementRequested({
      buyerName: "Hotel Čaplja d.o.o.",
      buyerNote: null,
      url: SUPPLIER_URL,
    });
    expect(mail.subject).toBe("Novi zahtjev za ugovor: Hotel Čaplja d.o.o.");
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("firma Hotel Čaplja d.o.o. traži ugovor");
      expect(text).toContain("prihvatiti ili odbiti");
      expect(text).toContain(SUPPLIER_URL);
      expect(text).not.toContain("Napomena kupca");
    }
    expect(mail.html.split(`href="${SUPPLIER_URL}"`).length - 1).toBe(2);
    expect(mail.html).toContain('lang="sr-Latn-ME"');
  });

  it("shows the buyer's note when there is one, with its line breaks", async () => {
    const mail = await renderAgreementRequested({
      buyerName: "Kafe Luna",
      buyerNote: "Naručujemo svake sedmice.\nTreba nam rok od 30 dana.",
      url: SUPPLIER_URL,
    });
    expect(mail.html).toContain("Napomena kupca:");
    expect(mail.html).toContain("white-space:pre-line");
    expect(mail.text).toContain("Naručujemo svake sedmice.");
    expect(mail.text).toContain("Treba nam rok od 30 dana.");
  });

  it("escapes HTML in the names and notes (user input)", async () => {
    const mail = await renderAgreementRequested({
      buyerName: "<b>Firma</b>",
      buyerNote: '<script>alert("x")</script>',
      url: SUPPLIER_URL,
    });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>Firma</b>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});

describe("renderAgreementDecided", () => {
  it("accepted: says so, names the supplier, links to the buyer's contracts", async () => {
    const mail = await decided({});
    expect(mail.subject).toBe(
      "Dobavljač Đurđevak d.o.o. je prihvatio Vaš zahtjev za ugovor",
    );
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("možete izabrati direktnu kupovinu");
      expect(text).toContain(BUYER_URL);
      expect(text).not.toContain("Rok plaćanja");
      expect(text).not.toContain("Napomena dobavljača");
    }
  });

  it("accepted with a payment term: the term in correct Montenegrin plural", async () => {
    expect((await decided({ paymentTermDays: 1 })).text).toContain(
      "Rok plaćanja: 1 dan",
    );
    expect((await decided({ paymentTermDays: 21 })).text).toContain(
      "Rok plaćanja: 21 dan",
    );
    expect((await decided({ paymentTermDays: 3 })).text).toContain(
      "Rok plaćanja: 3 dana",
    );
    expect((await decided({ paymentTermDays: 30 })).text).toContain(
      "Rok plaćanja: 30 dana",
    );
    expect((await decided({ paymentTermDays: 0 })).text).toContain(
      "Rok plaćanja: 0 dana",
    );
  });

  it("rejected: says so, points to card payment, never shows a payment term", async () => {
    const mail = await decided({
      accepted: false,
      paymentTermDays: 30,
      supplierNote: "Trenutno ne primamo nove kupce.",
    });
    expect(mail.subject).toBe(
      "Dobavljač Đurđevak d.o.o. nije prihvatio Vaš zahtjev za ugovor",
    );
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("plaćanjem karticom");
      expect(text).toContain("Napomena dobavljača:");
      expect(text).toContain("Trenutno ne primamo nove kupce.");
      expect(text).not.toContain("Rok plaćanja");
    }
  });

  it("is complete: no leftover keys or placeholders, no HTML in the plain text", async () => {
    for (const mail of [
      await decided({ paymentTermDays: 5, supplierNote: "x" }),
      await decided({ accepted: false }),
      await renderAgreementRequested({
        buyerName: "A",
        buyerNote: "b",
        url: SUPPLIER_URL,
      }),
    ]) {
      for (const text of [mail.subject, mail.html, mail.text]) {
        expect(text).not.toMatch(/\{(buyer|supplier|days)\}|agreement\./);
      }
      expect(mail.text).not.toMatch(/<[a-z!/][^>]*>/i);
      expect(mail.html).toContain("HoReCa Marketplace");
    }
  });
});
