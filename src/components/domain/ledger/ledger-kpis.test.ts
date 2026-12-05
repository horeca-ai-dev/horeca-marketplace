/**
 * LedgerKpis as server-rendered HTML: the secondary line under "Platforma duguje dobavljačima" (#246) — the part
 * still awaiting card payment, shown next to the figure and never subtracted from it.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import type { SupplierBalancesPage } from "@/lib/schemas/ledger";
import messages from "../../../../messages/sr-Latn-ME.json";
import { LedgerKpis, LedgerKpisSkeleton } from "./ledger-kpis";

const KPIS: SupplierBalancesPage["kpis"] = {
  owedToSuppliersCents: 50_000,
  awaitingCardPaymentCents: 12_000,
  owedBySuppliersCents: 3_000,
  commissionCents: 4_000,
  paidOutCents: 20_000,
};

function html(kpis: SupplierBalancesPage["kpis"]) {
  const props = {
    locale: "sr-Latn-ME",
    timeZone: "Europe/Podgorica",
    messages,
    children: createElement(LedgerKpis, { kpis }),
  } as const;
  return renderToStaticMarkup(createElement(NextIntlClientProvider, props));
}

/** A non-breaking space, as the HTML carries it. */
const text = (out: string) => out.replaceAll(" ", " ");

describe("LedgerKpis", () => {
  it("names the part awaiting card payment under the figure, which stays whole", () => {
    const out = text(html(KPIS));
    expect(out).toContain("od toga čeka plaćanje karticom: 120,00 €");
    // Not subtracted: the figure is the domain's 500,00 €, not 380,00 €.
    expect(out).toContain("500,00 €");
    expect(out).not.toContain("380,00");
  });

  it("at 0 the text is left out, and its line stays so the cell keeps its height", () => {
    const out = text(html({ ...KPIS, awaitingCardPaymentCents: 0 }));
    expect(out).not.toContain("od toga");
    expect(out).not.toContain('data-slot="kpi-awaiting"');
    expect(out).toContain('<dd aria-hidden="true" class="text-sm">');
    expect(out).toContain("500,00 €");
  });

  it("only the first figure has the line; the skeleton reserves it too", () => {
    expect(html(KPIS).match(/<dd/g)).toHaveLength(5);
    const skeleton = renderToStaticMarkup(createElement(LedgerKpisSkeleton));
    expect(skeleton.match(/<span class="text-sm">/g)).toHaveLength(1);
  });
});
