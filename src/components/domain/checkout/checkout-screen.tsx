"use client";

/**
 * The checkout screen (D9-A1; DESIGN.md → Key layouts → Cart / Checkout; decision 012 §2, §7; decision 11.8).
 *
 *   left    one card per supplier group — a future sub-order: its lines with the supplier's FRESH stock answer,
 *           the group's net / VAT / gross and the purchase mode (the cart's radio options, same `?direct=`).
 *           A group that cannot be ordered now says why and stays in the cart; the others are ordered.
 *           While card payment is off (`cardEnabled`, until D11-B2): the card option is switched off with
 *           its reason, a contract group is direct — the address's `?direct=` is rewritten to say so
 *           (replaceState, no history entry) — and a group without a contract shows one reason, no radios.
 *   right   the delivery location and the summary: net, VAT, "charged to your card now" / "invoiced by
 *           suppliers", the total, and the page's ONE solid green button.
 *
 * What is ordered, the split and the amounts come from `selectCheckout` (pure; sums by money.ts — rule 7).
 * `BigInt()` here is a type conversion for MoneyText, never arithmetic.
 *
 * Placing the order (`placeOrderAction`):
 *   placed    → a FULL page load of the payment page (when the server answers one, D11-B2) or the confirmation
 *               page — the buyer layout then reads the cart again, so the header count is right.
 *   changed   → nothing was ordered: the fresh view replaces the one shown, the differences are listed in an
 *               alert that takes the focus, and the buyer confirms again.
 *   an error  → its text above the button (src/lib/checkout/errors.ts).
 * The idempotency key belongs to the order draft (src/lib/checkout/attempt.ts): a double click or a retry after
 * a lost answer sends the same key, so the server answers the same order. The button is also off while sending.
 *
 * The server's view (`view`, a new object on every render of the page) wins over a `changed` answer kept
 * here: "Provjerite ponovo" renders the page again, which asks every supplier's stock API again.
 */
import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ButtonSpinner } from "@/components/domain/cart/cart-error";
import {
  AmountRows,
  CART_CARD,
  CART_LAYOUT,
  CART_SUMMARY,
} from "@/components/domain/cart/cart-page-view";
import { ModeOptions } from "@/components/domain/cart/mode-options";
import { MoneyText } from "@/components/domain/money-text";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { loadPage } from "@/lib/auth/load-page";
import { CART_HREF } from "@/lib/cart/href";
import { DIRECT_PARAM, readDirectChoice } from "@/lib/cart/modes";
import { attemptFor, type Attempt } from "@/lib/checkout/attempt";
import { checkoutChanges, type GroupChange } from "@/lib/checkout/changes";
import {
  mapCheckoutActionError,
  type CheckoutErrorKey,
} from "@/lib/checkout/errors";
import { orderConfirmationHref, withDirectChoice } from "@/lib/checkout/href";
import {
  forcedDirectParam,
  orderDraftOf,
  selectCheckout,
  type SelectedGroup,
} from "@/lib/checkout/selection";
import { formatMoney, formatNumber } from "@/lib/format";
import type { CheckoutLine, CheckoutView } from "@/lib/schemas/checkout";
import { cn } from "@/lib/utils";
import { placeOrderAction } from "@/server/actions/checkout";
import { TEXT_LINK } from "@/components/domain/text-link";

/** A delivery location as the checkout needs it (the page maps it from the domain's record). */
export type CheckoutLocation = {
  id: string;
  label: string;
  addressLine: string;
  city: string;
  postalCode: string;
  isDefault: boolean;
};

const COMPANY_HREF = "/buyer/company";
const NEW_LOCATION_HREF = "/buyer/company?open=new";
/**
 * The confirm button. Its label names the supplier count ("… (3 dobavljača)") and is as wide as a phone's
 * summary: it may wrap onto a second line instead of running over the button's edges.
 */
const SUBMIT = "mt-4 h-auto min-h-(--control-h) w-full py-2 whitespace-normal";
const LOCATION_LINK = cn(TEXT_LINK, "text-sm");

/** The fresh stock answer as a stock badge; enough stock shows no badge. */
const STOCK_BADGE = {
  ok: null,
  insufficient: "out_of_stock",
  unknown: "unknown",
} as const;

function Line({ line }: { line: CheckoutLine }) {
  const t = useTranslations();
  const badge = STOCK_BADGE[line.stock];
  return (
    <li className="flex items-start justify-between gap-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <p>{line.name}</p>
        <p className="text-sm text-muted-foreground">
          {t("checkout.line.quantityPrice", {
            qty: formatNumber(line.quantity),
            unit: t(`catalogue.units.${line.unit}`),
            price: formatMoney(BigInt(line.unitPriceCents)),
          })}{" "}
          · {t("catalogue.list.priceNote")}
        </p>
        {badge ? (
          <p>
            <StatusBadge entity="stock" status={badge} />
          </p>
        ) : null}
        {line.priceChanged ? (
          <p className="text-sm font-medium">
            {t("checkout.line.priceChanged")}
          </p>
        ) : null}
      </div>
      <MoneyText
        cents={BigInt(line.netCents)}
        tabular
        className="shrink-0 font-medium"
      />
    </li>
  );
}

function Group({
  selected,
  activeSupplierIds,
  cardEnabled,
}: {
  selected: SelectedGroup;
  activeSupplierIds: readonly string[];
  cardEnabled: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const titleId = useId();
  const [checking, startChecking] = useTransition();
  const { group, state } = selected;
  return (
    <section
      aria-labelledby={titleId}
      data-slot="checkout-group"
      data-state={state}
      className={CART_CARD}
    >
      <h2 id={titleId} className="text-lg">
        {group.supplierName}
      </h2>
      {state === "ordered" ? null : (
        <div className="mt-2 flex flex-col items-start gap-2">
          <p className="text-sm font-medium">
            {state === "stock_unknown"
              ? t("checkout.group.unknown")
              : state === "out_of_stock"
                ? t("checkout.group.outOfStock")
                : t("checkout.group.cardUnavailable")}
          </p>
          {state === "stock_unknown" ? (
            <Button
              type="button"
              disabled={checking}
              // Renders the page again: every supplier's stock API is asked again.
              onClick={() => startChecking(() => router.refresh())}
            >
              {checking ? <ButtonSpinner /> : null}
              {checking
                ? t("checkout.group.retrying")
                : t("checkout.group.retry")}
            </Button>
          ) : null}
        </div>
      )}
      <ul
        aria-label={t("cart.lines", { name: group.supplierName })}
        className="mt-2 divide-y divide-border border-y border-border"
      >
        {group.lines.map((line) => (
          <Line key={line.productId} line={line} />
        ))}
      </ul>
      <AmountRows
        amounts={group}
        labels={{
          net: t("cart.group.net"),
          vat: t("cart.group.vat"),
          gross: t("cart.group.gross"),
        }}
        className="mt-3 ml-auto max-w-xs"
      />
      {/* No mode to choose: card payment is off and there is no contract — the reason above says so. */}
      {state === "card_unavailable" ? null : (
        <div className="mt-4">
          <ModeOptions
            supplierOrgId={group.supplierOrgId}
            supplierName={group.supplierName}
            agreement={group.agreement}
            grossCents={group.grossCents}
            activeSupplierIds={activeSupplierIds}
            cardEnabled={cardEnabled}
          />
        </div>
      )}
    </section>
  );
}

/** The differences after a `changed` answer. Takes the focus, so it is read out and seen. */
function ChangedNotice({ changes }: { changes: readonly GroupChange[] }) {
  const t = useTranslations("checkout.changed");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [changes]);
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      data-slot="checkout-changed"
      className="rounded-md bg-attention-bg p-4 text-attention-text"
    >
      <p className="font-semibold">{t("title")}</p>
      <p className="mt-1 text-sm">{t("description")}</p>
      {changes.map((change) => (
        <div key={change.supplierOrgId} className="mt-3 text-sm">
          <p className="font-medium">{change.supplierName}</p>
          <ul className="mt-1 list-disc pl-5">
            {change.gone ? <li>{t("groupGone")}</li> : null}
            {change.availability === "unknown" ? <li>{t("unknown")}</li> : null}
            {change.availability === "out_of_stock" ? (
              <li>{t("outOfStock")}</li>
            ) : null}
            {change.directLost ? <li>{t("directLost")}</li> : null}
            {change.lines.map((line, index) => (
              <li key={index}>
                {line.kind === "price"
                  ? t("price", {
                      name: line.name,
                      old: formatMoney(BigInt(line.oldCents)),
                      new: formatMoney(BigInt(line.newCents)),
                    })
                  : line.kind === "quantity"
                    ? t("quantity", {
                        name: line.name,
                        old: formatNumber(line.oldQuantity),
                        new: formatNumber(line.newQuantity),
                      })
                    : t(line.kind, { name: line.name })}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function SummaryRow({
  label,
  cents,
  strong = false,
}: {
  label: string;
  cents: number;
  strong?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-4",
        strong && "text-base font-semibold",
      )}
    >
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd>
        <MoneyText cents={BigInt(cents)} tabular />
      </dd>
    </div>
  );
}

export function CheckoutScreen({
  view: serverView,
  locations,
  cardEnabled,
}: {
  view: CheckoutView;
  /** The buyer's active delivery locations, the default first. */
  locations: readonly CheckoutLocation[];
  /** Whether card groups can be ordered (the payment integration exists). */
  cardEnabled: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const summaryId = useId();
  const locationId = useId();
  const reasonId = useId();
  const direct = useSearchParams().get(DIRECT_PARAM);

  // A `changed` answer, kept only while the page still shows the server view it was an answer to.
  const [fresh, setFresh] = useState<{
    base: CheckoutView;
    view: CheckoutView;
    changes: GroupChange[];
  } | null>(null);
  const answered = fresh?.base === serverView ? fresh : null;
  const view = answered?.view ?? serverView;

  const [chosenLocation, setChosenLocation] = useState<string | null>(null);
  const location =
    locations.find((l) => l.id === chosenLocation) ?? locations[0] ?? null;

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<CheckoutErrorKey | null>(null);
  // Same-tick guard: a second click arrives before `sending` is rendered.
  const busy = useRef(false);
  const attempt = useRef<Attempt | null>(null);

  const selection = selectCheckout(view, readDirectChoice(direct), cardEnabled);
  const draft = location ? orderDraftOf(selection, location.id) : null;
  const activeSupplierIds = view.groups
    .filter((group) => group.agreement.status === "active")
    .map((group) => group.supplierOrgId);
  const cardKeptOut = selection.groups.some(
    (g) => g.state === "card_unavailable",
  );

  // Card payment is off: the address must not keep saying "card" for a group that is ordered directly.
  const forcedDirect = forcedDirectParam(view, direct, cardEnabled);
  useEffect(() => {
    if (forcedDirect === null) return;
    const url = new URL(window.location.href);
    url.searchParams.set(DIRECT_PARAM, forcedDirect);
    window.history.replaceState(null, "", url);
  }, [forcedDirect]);

  async function submit() {
    if (busy.current || !draft) return;
    busy.current = true;
    setSending(true);
    setError(null);
    attempt.current = attemptFor(attempt.current, draft, () =>
      crypto.randomUUID(),
    );
    const result = await placeOrderAction({
      idempotencyKey: attempt.current.key,
      ...draft,
    }).catch(() => undefined);

    const answer = result?.data;
    if (answer?.status === "placed") {
      // The page is leaving: the button stays "sending".
      const { id, paymentRedirectUrl } = answer.order;
      if (paymentRedirectUrl) window.location.assign(paymentRedirectUrl);
      else loadPage(orderConfirmationHref(id));
      return;
    }
    busy.current = false;
    setSending(false);
    if (answer?.status === "changed") {
      setFresh({
        base: serverView,
        view: answer.checkout,
        changes: checkoutChanges(view, answer.checkout),
      });
      return;
    }
    const failure = mapCheckoutActionError(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/login");
      return;
    }
    setError(failure.key);
    // Something on the page is stale (a location, a contract, the cart): read it again.
    if (
      failure.key !== "checkout.errors.generic" &&
      failure.key !== "checkout.errors.forbidden"
    ) {
      router.refresh();
    }
  }

  const blockedReason = !location
    ? t("checkout.summary.noLocation")
    : selection.subOrderCount === 0
      ? t("checkout.summary.nothing")
      : null;
  const submitLabel = t("checkout.summary.submit", {
    count: selection.subOrderCount,
  });

  return (
    <div className={CART_LAYOUT}>
      <div className="flex min-w-0 flex-col gap-6">
        {answered ? <ChangedNotice changes={answered.changes} /> : null}
        {selection.groups.map((selected) => (
          <Group
            key={selected.group.supplierOrgId}
            selected={selected}
            activeSupplierIds={activeSupplierIds}
            cardEnabled={cardEnabled}
          />
        ))}
      </div>

      <aside
        aria-labelledby={summaryId}
        data-slot="checkout-summary"
        className={CART_SUMMARY}
      >
        <h2 id={summaryId} className="text-lg">
          {t("checkout.summary.title")}
        </h2>

        <div className="mt-3 flex flex-col gap-2">
          {location ? (
            <>
              <Label htmlFor={locationId}>{t("checkout.location.title")}</Label>
              <Select value={location.id} onValueChange={setChosenLocation}>
                <SelectTrigger id={locationId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {locations.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.isDefault
                        ? t("checkout.location.default", { label: l.label })
                        : l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-sm text-muted-foreground">
                {location.addressLine}, {location.postalCode} {location.city}
              </p>
              <p>
                <Link href={COMPANY_HREF} className={LOCATION_LINK}>
                  {t("checkout.location.manage")}
                </Link>
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-medium">
                {t("checkout.location.title")}
              </p>
              <p className="text-sm">{t("checkout.location.none")}</p>
              <p>
                <Link href={NEW_LOCATION_HREF} className={LOCATION_LINK}>
                  {t("checkout.location.add")}
                </Link>
              </p>
            </>
          )}
        </div>

        <dl className="mt-4 flex flex-col gap-1 border-t border-border pt-4 text-sm">
          <SummaryRow
            label={t("checkout.summary.net")}
            cents={selection.netCents}
          />
          <SummaryRow
            label={t("checkout.summary.vat")}
            cents={selection.vatCents}
          />
          <div className="my-2 flex flex-col gap-1 border-y border-border py-2">
            <SummaryRow
              label={t("checkout.summary.card")}
              cents={selection.cardGrossCents}
            />
            <SummaryRow
              label={t("checkout.summary.direct")}
              cents={selection.directGrossCents}
            />
          </div>
          <SummaryRow
            label={t("checkout.summary.gross")}
            cents={selection.grossCents}
            strong
          />
        </dl>
        {cardKeptOut ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {t("checkout.summary.cardSoon")}
          </p>
        ) : null}
        {selection.leftCount > 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("checkout.summary.left", { count: selection.leftCount })}
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="mt-3 text-sm text-negative-text">
            {t(error)}
          </p>
        ) : null}
        {blockedReason ? (
          <>
            <Button
              type="button"
              variant="primary"
              aria-disabled="true"
              aria-describedby={reasonId}
              className={cn(
                SUBMIT,
                "cursor-not-allowed opacity-50 hover:bg-primary",
              )}
            >
              {submitLabel}
            </Button>
            <p id={reasonId} className="mt-2 text-xs text-muted-foreground">
              {blockedReason}
            </p>
          </>
        ) : (
          <Button
            type="button"
            variant="primary"
            disabled={sending}
            onClick={submit}
            className={SUBMIT}
          >
            {sending ? <ButtonSpinner /> : null}
            {sending ? t("checkout.summary.submitting") : submitLabel}
          </Button>
        )}
        <Button asChild className="mt-2 w-full">
          <Link href={withDirectChoice(CART_HREF, direct)}>
            {t("checkout.editCart")}
          </Link>
        </Button>
      </aside>
    </div>
  );
}
