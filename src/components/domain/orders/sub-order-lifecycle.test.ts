/**
 * The server-rendered HTML of the D12-A1 pieces: the StepperTimeline and the status buttons. The rules themselves
 * are tested in `src/lib/orders/` (the machine, `subOrderButtonsOf`); this checks what the reader gets.
 */
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type { SubOrderEvent } from "@/lib/schemas/order";
import messages from "../../../../messages/sr-Latn-ME.json";
import { StepperTimeline } from "./stepper-timeline";

// The Server Action module pulls in the server (env, database); rendering never calls it.
vi.mock("@/server/actions/orders", () => ({
  transitionSubOrderAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const { SubOrderActions } = await import("./sub-order-actions");

function html(element: ReactElement) {
  const props = {
    locale: "sr-Latn-ME",
    timeZone: "Europe/Podgorica",
    messages,
    children: element,
  } as const;
  return renderToStaticMarkup(createElement(NextIntlClientProvider, props));
}

/** The attribute — the button's class list also contains the word (`disabled:opacity-50`). */
const DISABLED = ' disabled=""';
const SUB_ORDER_ID = "00000000-0000-4000-8000-000000000001";
const NUMBER = "ORD-2026-000123-1";

const event = (over: Partial<SubOrderEvent>): SubOrderEvent => ({
  fromStatus: "pending",
  toStatus: "confirmed",
  at: "2026-12-04T10:00:00.000Z",
  by: "supplier",
  note: null,
  ...over,
});

describe("StepperTimeline", () => {
  const timeline = (events: SubOrderEvent[]) =>
    html(createElement(StepperTimeline, { events, label: "Istorija" }));

  it("lists the steps oldest first: what happened, when and which side did it", () => {
    const out = timeline([
      event({ fromStatus: null, toStatus: "pending", by: "buyer" }),
      event({ at: "2026-12-04T11:30:00.000Z" }),
      event({
        fromStatus: "confirmed",
        toStatus: "shipped",
        at: "2026-12-05T08:05:00.000Z",
      }),
    ]);
    const order = ["Naručeno", "Potvrđeno", "Poslato"].map((label) =>
      out.indexOf(`>${label}<`),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The first event is "ordered", not the badge's "pending".
    expect(out).not.toContain("Na čekanju");
    expect(out).toMatch(/04\.12\.2026\.? u 11:00 · Kupac/);
    expect(out).toMatch(/04\.12\.2026\.? u 12:30 · Dobavljač/);
    expect(out).toMatch(/05\.12\.2026\.? u 09:05 · Dobavljač/);
    expect(out).toContain('aria-label="Istorija"');
  });

  it("marks only the latest step as the current one", () => {
    const out = timeline([
      event({ fromStatus: null, toStatus: "pending", by: "buyer" }),
      event({}),
    ]);
    expect(out.split('aria-current="step"').length - 1).toBe(1);
    expect(out).toMatch(/data-status="confirmed"[^>]*aria-current="step"/);
  });

  it("a cancellation shows who cancelled and a person's reason as written (escaped)", () => {
    const out = timeline([
      event({
        toStatus: "cancelled",
        by: "platform",
        note: "Dupla porudžbina <b>x</b>",
      }),
    ]);
    expect(out).toContain(">Otkazano<");
    expect(out).toContain("· Platforma");
    expect(out).toContain("Razlog: Dupla porudžbina &lt;b&gt;x&lt;/b&gt;");
  });

  it("a system cancellation shows its code in words", () => {
    const out = timeline([
      event({ toStatus: "cancelled", by: "system", note: "payment_expired" }),
    ]);
    expect(out).toContain("· Automatski");
    expect(out).toContain(
      "Razlog: Plaćanje karticom nije izvršeno na vrijeme.",
    );
    expect(out).not.toContain("payment_expired");
  });
});

describe("SubOrderActions", () => {
  const actions = (
    side: "buyer" | "supplier" | "platform",
    state: {
      status: "pending" | "confirmed" | "shipped" | "delivered" | "cancelled";
      mode?: "direct" | "platform";
      orderPaymentStatus?: "unpaid" | "paid" | "not_applicable";
    },
  ) =>
    html(
      createElement(SubOrderActions, {
        subOrderId: SUB_ORDER_ID,
        number: NUMBER,
        side,
        state: {
          mode: "direct",
          orderPaymentStatus: "not_applicable",
          ...state,
        },
      }),
    );
  const primaries = (out: string) => out.split("bg-primary ").length - 1;

  it("supplier, pending: one green Confirm and a secondary Cancel", () => {
    const out = actions("supplier", { status: "pending" });
    expect(out).toContain("Potvrdite porudžbinu");
    expect(out).toContain(">Otkažite porudžbinu<");
    expect(out).toContain(`aria-label="Otkažite porudžbinu: ${NUMBER}"`);
    expect(primaries(out)).toBe(1);
    expect(out).not.toContain(DISABLED);
    // The red button exists only inside the dialog.
    expect(out).not.toContain("bg-destructive");
  });

  it("supplier, confirmed and shipped: the next step only", () => {
    const confirmed = actions("supplier", { status: "confirmed" });
    expect(confirmed).toContain("Označite kao poslato");
    expect(confirmed).not.toContain("Potvrdite porudžbinu");
    expect(primaries(confirmed)).toBe(1);
    const shipped = actions("supplier", { status: "shipped" });
    expect(shipped).toContain("Označite kao isporučeno");
    expect(shipped).not.toContain("Otkažite");
    expect(primaries(shipped)).toBe(1);
  });

  it("supplier, unpaid card sub-order: Ship is disabled and the reason is visible text tied to it", () => {
    const out = actions("supplier", {
      status: "confirmed",
      mode: "platform",
      orderPaymentStatus: "unpaid",
    });
    const ship = /<button[^>]*>Označite kao poslato<\/button>/.exec(out)?.[0];
    expect(ship).toContain(DISABLED);
    const describedBy = /aria-describedby="([^"]+)"/.exec(ship ?? "")?.[1];
    expect(describedBy).toBeTruthy();
    expect(out).toContain(
      `<p id="${describedBy}" class="text-sm text-muted-foreground">Ovaj dio porudžbine se plaća karticom i još nije plaćen`,
    );
    // Cancel still works.
    expect(
      /<button[^>]*>Otkažite porudžbinu<\/button>/.exec(out)?.[0],
    ).not.toContain(DISABLED);
  });

  it("supplier, paid card sub-order: Ship works and no reason is shown", () => {
    const out = actions("supplier", {
      status: "confirmed",
      mode: "platform",
      orderPaymentStatus: "paid",
    });
    expect(out).not.toContain(DISABLED);
    expect(out).not.toContain("još nije plaćen");
  });

  it("buyer and platform: only a secondary cancel, while the machine allows it", () => {
    for (const [side, status] of [
      ["buyer", "pending"],
      ["platform", "pending"],
      ["platform", "confirmed"],
    ] as const) {
      const out = actions(side, { status });
      expect(out).toContain(">Otkažite ovaj dio<");
      expect(primaries(out)).toBe(0);
    }
  });

  it("renders nothing when the side can do nothing", () => {
    expect(actions("buyer", { status: "confirmed" })).toBe("");
    expect(actions("platform", { status: "shipped" })).toBe("");
    for (const status of ["delivered", "cancelled"] as const) {
      expect(actions("supplier", { status })).toBe("");
    }
  });
});
