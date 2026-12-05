/**
 * The SubOrderCard's `timeline` slot as server-rendered HTML: the order panels (buyer, admin) pass the sub-order's
 * history into it; the confirmation page passes nothing and gets the card as before.
 */
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { SAMPLE_SUB_ORDERS } from "@/lib/orders/testing/order-detail-fixture";
import messages from "../../../../messages/sr-Latn-ME.json";
import { StepperTimeline } from "./stepper-timeline";

// The card shares its amount rows with the cart, whose module also imports Server Actions (server-only: env,
// database); rendering a sub-order never calls them.
vi.mock("server-only", () => ({}));
vi.mock("@/server/actions/cart", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const { SubOrderCard } = await import("./sub-order-card");

function html(element: ReactElement) {
  const props = {
    locale: "sr-Latn-ME",
    timeZone: "Europe/Podgorica",
    messages,
    children: element,
  } as const;
  return renderToStaticMarkup(createElement(NextIntlClientProvider, props));
}

const subOrder = SAMPLE_SUB_ORDERS.DIRECT;

describe("SubOrderCard timeline slot", () => {
  it("frames the history under „Istorija\", one heading level below the card's own", () => {
    const out = html(
      createElement(SubOrderCard, {
        subOrder,
        headingLevel: "h4",
        timeline: createElement(StepperTimeline, {
          events: subOrder.history,
          label: `Istorija porudžbine ${subOrder.number}`,
        }),
      }),
    );
    expect(out).toContain('data-slot="sub-order-history"');
    expect(out).toMatch(/<h5[^>]*>Istorija<\/h5>/);
    expect(out).toContain(
      `aria-label="Istorija porudžbine ${subOrder.number}"`,
    );
    expect(out).toContain("Naručeno");
    expect(out).toContain("Kupac");
  });

  it("without a timeline the card has no history part (the confirmation page)", () => {
    const out = html(createElement(SubOrderCard, { subOrder }));
    expect(out).not.toContain('data-slot="sub-order-history"');
    expect(out).not.toContain("Istorija");
  });
});
