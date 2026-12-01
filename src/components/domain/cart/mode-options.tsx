"use client";

/**
 * The purchase mode of one supplier group (D8-A1; DESIGN.md → Operations mode → "Purchase mode per supplier
 * group"; decision 012 §2): two radio options that say, in plain words, what happens to the money.
 *
 *   card      always possible. "{iznos} naplaćujemo sa Vaše kartice…" — the group's GROSS amount.
 *   direct    only under an ACTIVE contract. Without one the option stays visible, is switched off, SAYS WHY
 *             and offers "Zatražite ugovor" in the same place; while a request is waiting it shows the
 *             request's status instead.
 *
 * `cardEnabled={false}` (the checkout, until the payment integration of D11-B2): the card option is switched
 * off, is never shown as chosen and says "Plaćanje karticom još nije dostupno." instead of what would be
 * charged. The cart page does not pass it — there the card option works as before.
 *
 * "Zatražite ugovor" is switched off with a visible reason until D9-A3 builds the request (`aria-disabled`:
 * it stays reachable by Tab, so the reason is read).
 *
 * The choice lives in the page's URL (`?direct=`, src/lib/cart/modes.ts): a reload keeps it. It is written
 * with `history.replaceState` — no new history entry and no request to the server; Next.js keeps
 * `useSearchParams` in step with it (Next 16.4 docs → Linking and navigating → Native History API). The
 * current URL is read at the moment of the click, so choices in two groups never overwrite each other.
 */
import { useId, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  DIRECT_PARAM,
  directParamAfter,
  modeOfGroup,
  readDirectChoice,
} from "@/lib/cart/modes";
import { formatMoney } from "@/lib/format";
import type { AgreementState } from "@/lib/schemas/agreement";
import type { PurchaseMode } from "@/lib/schemas/checkout";
import { cn } from "@/lib/utils";

function Option({
  id,
  value,
  chosen,
  disabled = false,
  title,
  consequence,
  children,
}: {
  id: string;
  value: PurchaseMode;
  chosen: boolean;
  disabled?: boolean;
  title: string;
  /** One sentence: what happens to the money — or why the option cannot be chosen. */
  consequence: string;
  children?: ReactNode;
}) {
  return (
    <div
      data-slot="mode-option"
      className={cn(
        "flex gap-3 rounded-md border border-border p-4",
        chosen && "border-primary bg-selected",
      )}
    >
      <RadioGroupItem
        id={id}
        value={value}
        disabled={disabled}
        aria-describedby={`${id}-consequence`}
        className="mt-0.5"
      />
      <div className="min-w-0">
        <label
          htmlFor={id}
          className={cn(
            "block font-medium",
            disabled ? "text-muted-foreground" : "cursor-pointer",
          )}
        >
          {title}
        </label>
        <p
          id={`${id}-consequence`}
          className="mt-1 text-sm text-muted-foreground"
        >
          {consequence}
        </p>
        {children}
      </div>
    </div>
  );
}

export function ModeOptions({
  supplierOrgId,
  supplierName,
  agreement,
  grossCents,
  activeSupplierIds,
  cardEnabled = true,
}: {
  supplierOrgId: string;
  supplierName: string;
  agreement: AgreementState;
  /** The group's gross amount — what the card would be charged. */
  grossCents: number;
  /** The cart's groups with an active contract, in the cart's order (only they can be `direct`). */
  activeSupplierIds: readonly string[];
  /** `false`: card payment does not exist yet — the card option is off, with that reason. */
  cardEnabled?: boolean;
}) {
  const t = useTranslations("cart.mode");
  const id = useId();
  const params = useSearchParams();
  const chosen = modeOfGroup(
    { supplierOrgId, agreement },
    readDirectChoice(params.get(DIRECT_PARAM)),
  );
  // Without card payment only `direct` can be the choice — and only under an active contract.
  const mode: PurchaseMode | "" = cardEnabled
    ? chosen
    : agreement.status === "active"
      ? "direct"
      : "";

  function choose(next: string) {
    if (next !== "direct" && next !== "platform") return;
    const url = new URL(window.location.href);
    url.searchParams.set(
      DIRECT_PARAM,
      directParamAfter(
        activeSupplierIds,
        readDirectChoice(url.searchParams.get(DIRECT_PARAM)),
        supplierOrgId,
        next,
      ),
    );
    window.history.replaceState(null, "", url);
  }

  return (
    <RadioGroup
      value={mode}
      onValueChange={choose}
      aria-label={t("label", { name: supplierName })}
    >
      <Option
        id={`${id}-platform`}
        value="platform"
        chosen={mode === "platform"}
        disabled={!cardEnabled}
        title={t("platform.title")}
        consequence={
          cardEnabled
            ? t("platform.consequence", {
                amount: formatMoney(BigInt(grossCents)),
              })
            : t("platform.unavailable")
        }
      />
      {agreement.status === "active" ? (
        <Option
          id={`${id}-direct`}
          value="direct"
          chosen={mode === "direct"}
          title={t("direct.title")}
          consequence={t("direct.consequence")}
        >
          {agreement.paymentTermDays === null ? null : (
            <p className="mt-1 text-sm text-muted-foreground">
              {t("direct.term", { days: agreement.paymentTermDays })}
            </p>
          )}
        </Option>
      ) : (
        <Option
          id={`${id}-direct`}
          value="direct"
          chosen={false}
          disabled
          title={t("direct.title")}
          consequence={
            agreement.status === "requested"
              ? t("direct.requested")
              : t("direct.unavailable")
          }
        >
          {agreement.status === "requested" ? (
            <p className="mt-2">
              <StatusBadge entity="contract" status="requested" />
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button
                type="button"
                aria-disabled="true"
                aria-describedby={`${id}-request-reason`}
                className="cursor-not-allowed opacity-50 hover:bg-background"
              >
                {t("direct.request")}
              </Button>
              <p
                id={`${id}-request-reason`}
                className="text-xs text-muted-foreground"
              >
                {t("direct.requestSoon")}
              </p>
            </div>
          )}
        </Option>
      )}
    </RadioGroup>
  );
}
