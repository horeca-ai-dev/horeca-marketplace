import { describe, expect, it } from "vitest";
import {
  renderSubOrderStatusChanged,
  type SubOrderStatusChangedInput,
} from "./sub-order-status";

const BUYER_URL = "https://horeca.test/kupac/porudzbine?open=ord-1";
const SUPPLIER_URL = "https://horeca.test/dobavljac/porudzbine?open=sub-1";
const ORDER = "ORD-2026-000123";
const SUB_ORDER = "ORD-2026-000123-2";

const mail = (over: Partial<SubOrderStatusChangedInput>) =>
  renderSubOrderStatusChanged({
    audience: "buyer",
    orderNumber: ORDER,
    subOrderNumber: SUB_ORDER,
    supplierName: "Đurđevak d.o.o.",
    buyerName: "Hotel Čaplja d.o.o.",
    toStatus: "confirmed",
    by: "supplier",
    reason: null,
    refundCents: null,
    url: BUYER_URL,
    ...over,
  });

const toSupplier = (over: Partial<SubOrderStatusChangedInput>) =>
  mail({ audience: "supplier", url: SUPPLIER_URL, ...over });

describe("renderSubOrderStatusChanged — to the buyer", () => {
  it.each([
    [
      "confirmed",
      `Dobavljač Đurđevak d.o.o. je potvrdio porudžbinu ${SUB_ORDER}`,
      "je potvrdio svoj dio Vaše porudžbine",
    ],
    [
      "shipped",
      `Dobavljač Đurđevak d.o.o. je poslao porudžbinu ${SUB_ORDER}`,
      "je poslao svoj dio Vaše porudžbine",
    ],
    ["delivered", `Porudžbina ${SUB_ORDER} je isporučena`, "kao isporučen."],
  ] as const)(
    "%s: the supplier, both numbers and the link, nothing about a cancellation",
    async (toStatus, subject, sentence) => {
      const m = await mail({ toStatus });
      expect(m.subject).toBe(subject);
      for (const text of [m.html, m.text]) {
        expect(text).toContain("Poštovani,");
        expect(text).toContain(sentence);
        expect(text).toContain("Đurđevak d.o.o.");
        expect(text).toContain(ORDER);
        expect(text).toContain(`(broj ${SUB_ORDER})`);
        expect(text).toContain(BUYER_URL);
        expect(text).not.toContain("Razlog otkazivanja");
        expect(text).not.toContain("Ostali djelovi");
        expect(text).not.toContain("vraćen na karticu");
      }
      expect(m.html.split(`href="${BUYER_URL}"`).length - 1).toBe(2);
      expect(m.html).toContain('lang="sr-Latn-ME"');
    },
  );

  it.each([
    ["buyer", "otkazali ste dio Vaše porudžbine"],
    ["supplier", "dobavljač Đurđevak d.o.o. je otkazao svoj dio"],
    ["platform", "platforma je otkazala dio Vaše porudžbine"],
    ["system", "automatski je otkazan."],
  ] as const)("cancelled by %s: says who cancelled", async (by, sentence) => {
    const m = await mail({ toStatus: "cancelled", by, reason: "Nema robe." });
    expect(m.subject).toBe(`Porudžbina ${SUB_ORDER} je otkazana`);
    for (const text of [m.html, m.text]) {
      expect(text).toContain(sentence);
      expect(text).toContain(ORDER);
      expect(text).toContain("Razlog otkazivanja:");
      expect(text).toContain("Nema robe.");
      expect(text).toContain("Ostali djelovi porudžbine");
      expect(text).not.toContain("ne treba pripremati");
    }
  });

  it("cancelled with a refund: the amount going back to the card", async () => {
    const m = await mail({
      toStatus: "cancelled",
      reason: "Nema robe.",
      refundCents: 123456,
    });
    expect(m.text).toMatch(
      /Iznos od 1\.234,56\s€ biće vraćen na karticu kojom ste platili\./,
    );
  });

  it("no refund sentence without a refund, or for another status", async () => {
    for (const over of [
      { toStatus: "cancelled", refundCents: null },
      { toStatus: "cancelled", refundCents: 0 },
      { toStatus: "shipped", refundCents: 5000 },
    ] as const) {
      expect((await mail(over)).text).not.toContain("vraćen na karticu");
    }
  });

  it("cancelled without a reason: no reason block", async () => {
    const m = await mail({ toStatus: "cancelled", reason: null });
    expect(m.text).not.toContain("Razlog otkazivanja");
  });
});

describe("renderSubOrderStatusChanged — to the supplier", () => {
  it.each([
    ["confirmed", "je potvrđena", "je potvrđena."],
    ["shipped", "je poslata", "je označena kao poslata."],
    ["delivered", "je isporučena", "je označena kao isporučena."],
  ] as const)(
    "%s: its own sub-order and the buyer — never the order's number",
    async (toStatus, subjectEnd, sentence) => {
      const m = await toSupplier({ toStatus });
      expect(m.subject).toBe(`Porudžbina ${SUB_ORDER} ${subjectEnd}`);
      for (const text of [m.html, m.text]) {
        expect(text).toContain(
          `porudžbina ${SUB_ORDER} kupca Hotel Čaplja d.o.o.`,
        );
        expect(text).toContain(sentence);
        expect(text).toContain(SUPPLIER_URL);
        expect(text.replaceAll(SUB_ORDER, "")).not.toContain(ORDER);
        expect(text).not.toContain("Razlog otkazivanja");
        expect(text).not.toContain("ne treba pripremati");
      }
    },
  );

  it.each([
    ["buyer", "kupac Hotel Čaplja d.o.o. je otkazao porudžbinu"],
    ["supplier", "otkazali ste porudžbinu"],
    ["platform", "platforma je otkazala porudžbinu"],
    ["system", "automatski je otkazana."],
  ] as const)(
    "cancelled by %s: who cancelled, the reason, and not to prepare it",
    async (by, sentence) => {
      const m = await toSupplier({
        toStatus: "cancelled",
        by,
        reason: "Pogrešna količina.",
        refundCents: 123456,
      });
      expect(m.subject).toBe(`Porudžbina ${SUB_ORDER} je otkazana`);
      for (const text of [m.html, m.text]) {
        expect(text).toContain(sentence);
        expect(text).toContain("Pogrešna količina.");
        expect(text).toContain("Ovu porudžbinu ne treba pripremati ni slati.");
        expect(text).not.toContain("Ostali djelovi");
        // The refund is between the buyer and the platform.
        expect(text).not.toContain("vraćen na karticu");
        expect(text).not.toContain("1.234,56");
        expect(text.replaceAll(SUB_ORDER, "")).not.toContain(ORDER);
      }
    },
  );
});

describe("renderSubOrderStatusChanged — the reason", () => {
  it.each([
    ["payment_expired", "Plaćanje karticom nije izvršeno na vrijeme."],
    ["supplier_rejected", "Dobavljač nije prihvatio porudžbinu."],
  ] as const)(
    "a system reason (%s) is translated for both readers",
    async (reason, words) => {
      for (const render of [mail, toSupplier]) {
        const m = await render({ toStatus: "cancelled", by: "system", reason });
        expect(m.text).toContain(words);
        expect(m.text).not.toContain(reason);
        expect(m.html).not.toContain(reason);
      }
    },
  );

  it("a person's reason keeps its line breaks", async () => {
    const m = await mail({
      toStatus: "cancelled",
      reason: "Nema robe.\nJavićemo se sljedeće sedmice.",
    });
    expect(m.html).toContain("white-space:pre-line");
    expect(m.text).toContain("Nema robe.");
    expect(m.text).toContain("Javićemo se sljedeće sedmice.");
  });

  it("escapes HTML in the names and the reason (user input)", async () => {
    for (const render of [mail, toSupplier]) {
      const m = await render({
        toStatus: "cancelled",
        supplierName: "<b>Dobavljač</b>",
        buyerName: "<i>Kupac</i>",
        reason: '<script>alert("x")</script>',
      });
      expect(m.html).not.toContain("<script>");
      expect(m.html).not.toContain("<b>Dobavljač</b>");
      expect(m.html).not.toContain("<i>Kupac</i>");
      expect(m.html).toContain("&lt;script&gt;");
    }
  });
});
